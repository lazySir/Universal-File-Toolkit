import { test, expect, type Browser, type Page } from "@playwright/test";
import {
  PDFDocument,
  StandardFonts,
  TextRenderingMode,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setTextRenderingMode,
} from "pdf-lib";
import { strFromU8, unzipSync } from "fflate";
import { readFile, writeFile } from "node:fs/promises";

async function samplePdf(scan = false) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const first = pdf.addPage([612, 792]);
  first.drawRectangle({
    x: 40,
    y: 480,
    width: 530,
    height: 120,
    color: rgb(0.9, 0.95, 1),
    borderColor: rgb(0.1, 0.3, 0.6),
    borderWidth: 2,
  });
  first.drawLine({
    start: { x: 300, y: 480 },
    end: { x: 300, y: 600 },
    color: rgb(0.1, 0.3, 0.6),
    thickness: 1,
  });
  if (!scan) {
    first.drawText("Layout title", {
      x: 48,
      y: 720,
      font: bold,
      size: 24,
      color: rgb(0.2, 0.4, 0.8),
    });
    first.drawText("Left column", { x: 48, y: 550, font, size: 12 });
    first.drawText("Right column", { x: 330, y: 550, font, size: 12 });
  }
  const second = pdf.addPage([792, 612]);
  if (!scan)
    second.drawText("Landscape page", { x: 48, y: 500, font, size: 14 });
  return Buffer.from(await pdf.save());
}

/** A magazine page whose column baselines never align with each other. */
async function staggeredColumnPdf() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([600, 800]);
  const lines = [
    {
      text: "Full width heading above both independent text columns",
      x: 40,
      y: 750,
      size: 18,
    },
    { text: "Left paragraph one begins here.", x: 40, y: 700, size: 12 },
    { text: "Left paragraph one continues.", x: 40, y: 678, size: 12 },
    { text: "Left paragraph two begins here.", x: 40, y: 620, size: 12 },
    { text: "Left paragraph two ends here.", x: 40, y: 598, size: 12 },
    { text: "Right paragraph one begins here.", x: 330, y: 688, size: 12 },
    { text: "Right paragraph one continues.", x: 330, y: 666, size: 12 },
    { text: "Right paragraph two begins here.", x: 330, y: 608, size: 12 },
    { text: "Right paragraph two ends here.", x: 330, y: 586, size: 12 },
    {
      text: "Full width footer follows both independent text columns.",
      x: 40,
      y: 80,
      size: 12,
    },
  ].map((line) => ({
    ...line,
    // drawText emits an unkerned Tj string, so its actual painted advance is
    // the sum of glyph widths rather than pdf-lib's kerned string measurement.
    width: [...line.text].reduce(
      (sum, character) => sum + font.widthOfTextAtSize(character, line.size),
      0,
    ),
  }));
  // The content stream is deliberately in visual row order. A conversion must
  // infer the columns rather than use either stream order or baseline order.
  for (const line of [...lines].sort((a, b) => b.y - a.y))
    page.drawText(line.text, {
      x: line.x,
      y: line.y,
      size: line.size,
      font,
    });
  return { pdf: Buffer.from(await pdf.save()), lines };
}

async function mixedSizeBaselinePdf() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([600, 800]);
  page.drawText("small", { x: 40, y: 700, size: 12, font });
  page.drawText("LARGE", { x: 90, y: 700, size: 24, font });
  page.drawText("next line", { x: 40, y: 660, size: 12, font });
  return Buffer.from(await pdf.save());
}

async function specialTextPdf() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf
    .addPage([612, 792])
    .drawText("Ordinary editable page", { x: 48, y: 700, font, size: 18 });
  pdf.addPage([612, 792]).drawText("Diagonal protected page", {
    x: 100,
    y: 500,
    font,
    size: 18,
    rotate: degrees(45),
  });
  pdf.addPage([612, 792]).drawText("Translucent protected page", {
    x: 48,
    y: 700,
    font,
    size: 18,
    opacity: 0.5,
  });
  const hidden = pdf.addPage([612, 792]);
  hidden.drawRectangle({
    x: 48,
    y: 650,
    width: 220,
    height: 60,
    color: rgb(0.2, 0.4, 0.8),
  });
  hidden.pushOperators(
    pushGraphicsState(),
    setTextRenderingMode(TextRenderingMode.Invisible),
  );
  hidden.drawText("Hidden OCR protected page", {
    x: 48,
    y: 700,
    font,
    size: 18,
  });
  hidden.pushOperators(popGraphicsState());
  return Buffer.from(await pdf.save());
}

/** A true scanned fixture: the PDF contains one screenshot image and no text. */
async function scannedTextPdf(
  browser: Browser,
  chinese = false,
  chineseFont: "simsun" | "yahei" = "simsun",
) {
  const source = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    deviceScaleFactor: 1,
  });
  try {
    await source.setContent(
      '<!doctype html><html lang="' +
        (chinese ? "zh-CN" : "en") +
        '"><style>' +
        "html,body{margin:0;width:1200px;height:900px;background:white;color:#000}" +
        "main{position:absolute;left:100px;top:120px;font-family:" +
        (chinese
          ? chineseFont === "simsun"
            ? 'SimSun,"Microsoft YaHei",Arial,sans-serif'
            : '"Microsoft YaHei",SimSun,Arial,sans-serif'
          : "Arial,sans-serif") +
        ";font-size:64px;line-height:1.6}p{margin:0 0 36px}</style><main>" +
        (chinese
          ? "<p>中文测试 文件转换</p><p>OCR 48291</p>"
          : "<p>LOCAL OCR TEST</p><p>Invoice 48291</p>") +
        "</main></html>",
    );
    await source.evaluate(() => document.fonts.ready);
    const screenshot = await source.screenshot({ type: "png" });
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(screenshot);
    pdf.addPage([600, 450]).drawImage(image, {
      x: 0,
      y: 0,
      width: 600,
      height: 450,
    });
    return { pdf: Buffer.from(await pdf.save()), screenshot };
  } finally {
    await source.close();
  }
}

/** Native-resolution scan with independently checkable text and chart regions. */
async function scannedGraphicsPdf(browser: Browser, complexBackground = false) {
  const source = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    deviceScaleFactor: 1,
  });
  try {
    await source.setContent(`<!doctype html><html lang="en"><style>
      html,body{margin:0;width:1200px;height:900px;background:#fff;color:#000}
      p{position:absolute;left:100px;margin:0;font:64px/110px Arial,sans-serif}
      .plain{top:100px}
      .invoice{top:250px;${complexBackground ? "width:1000px;background:linear-gradient(90deg,#f0e8df,#c8e3f8)" : ""}}
      svg{position:absolute;left:80px;top:440px}
      </style><p class="plain">LOCAL OCR TEST</p>
      <p class="invoice">Invoice 48291</p>
      <svg width="1000" height="380" viewBox="0 0 1000 380" aria-label="bar chart">
        <path d="M20 10 V360 H980" fill="none" stroke="#000" stroke-width="4"/>
        <path d="M20 120 H980 M20 240 H980" fill="none" stroke="#999" stroke-width="2"/>
        <rect x="100" y="160" width="140" height="200" fill="#2468ac"/>
        <rect x="360" y="60" width="140" height="300" fill="#2d8b57"/>
        <rect x="620" y="220" width="140" height="140" fill="#e4aa35"/>
      </svg></html>`);
    await source.evaluate(() => document.fonts.ready);
    const screenshot = await source.screenshot({ type: "png" });
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(screenshot);
    pdf.addPage([600, 450]).drawImage(image, {
      x: 0,
      y: 0,
      width: 600,
      height: 450,
    });
    return { pdf: Buffer.from(await pdf.save()), screenshot };
  } finally {
    await source.close();
  }
}

async function compareScanRegions(
  page: Page,
  source: Uint8Array,
  background: Uint8Array,
) {
  return page.evaluate(
    async ({ original, exported }) => {
      const load = (bytes: number[]) =>
        createImageBitmap(
          new Blob([new Uint8Array(bytes)], { type: "image/png" }),
        );
      const [originalImage, exportedImage] = await Promise.all([
        load(original),
        load(exported),
      ]);
      const pixels = (bitmap: ImageBitmap) => {
        const canvas = document.createElement("canvas");
        canvas.width = 1200;
        canvas.height = 900;
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0, 1200, 900);
        return context.getImageData(0, 0, 1200, 900).data;
      };
      const before = pixels(originalImage);
      const after = pixels(exportedImage);
      const region = (
        left: number,
        top: number,
        width: number,
        height: number,
      ) => {
        let changedPixels = 0;
        let originalInkPixels = 0;
        let exportedInkPixels = 0;
        for (let y = top; y < top + height; y++) {
          for (let x = left; x < left + width; x++) {
            const offset = (y * 1200 + x) * 4;
            if (
              [0, 1, 2, 3].some(
                (channel) =>
                  before[offset + channel] !== after[offset + channel],
              )
            )
              changedPixels++;
            if ([0, 1, 2].some((channel) => before[offset + channel] < 250))
              originalInkPixels++;
            if ([0, 1, 2].some((channel) => after[offset + channel] < 250))
              exportedInkPixels++;
          }
        }
        return { changedPixels, originalInkPixels, exportedInkPixels };
      };
      const result = {
        firstLine: region(80, 90, 1050, 130),
        invoice: region(80, 240, 1050, 130),
        chart: region(75, 435, 1010, 390),
      };
      originalImage.close();
      exportedImage.close();
      return result;
    },
    { original: [...source], exported: [...background] },
  );
}

function documentText(xml: string): string {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
    .map((match) => match[1])
    .join(" ")
    .replace(/\s+/g, " ");
}

function characterErrors(actual: string, expected: string) {
  const left = [...actual];
  const right = [...expected];
  let previous = right.map((_, index) => index + 1);
  previous.unshift(0);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length];
}

async function trackOcrWorkers(page: Page) {
  await page.addInitScript(() => {
    const state = { created: 0, terminated: 0 };
    (window as unknown as { ocrWorkerState: typeof state }).ocrWorkerState =
      state;
    const NativeWorker = window.Worker;
    const tracked = new WeakSet<Worker>();
    const terminated = new WeakSet<Worker>();
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (
          new URL(String(url), location.href).pathname.endsWith(
            "/ocr/worker.min.js",
          )
        ) {
          tracked.add(this);
          state.created += 1;
        }
      }
      override terminate() {
        if (tracked.has(this) && !terminated.has(this)) {
          terminated.add(this);
          state.terminated += 1;
        }
        super.terminate();
      }
    };
  });
}

async function ocrWorkerState(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          ocrWorkerState: { created: number; terminated: number };
        }
      ).ocrWorkerState,
  );
}

async function choose(page: Page, buffer: Buffer, name = "sample.pdf") {
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: "application/pdf", buffer });
  await expect(page.locator(".file-name").first()).toHaveText(name);
}

async function resultBytes(page: Page, timeout = 5000) {
  await expect(page.locator(".output-row")).toHaveCount(1, { timeout });
  const download = page.waitForEvent("download");
  await page.locator(".download-button").click();
  const file = await download;
  const path = await file.path();
  if (!path) throw new Error("No download path");
  return { name: file.suggestedFilename(), bytes: await readFile(path) };
}

test("editable Word retains text coordinates, color, graphics and mixed page sizes", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("editable");
  await choose(page, await samplePdf());
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  await writeFile(test.info().outputPath("layout.docx"), output.bytes);
  expect(output.name).toBe("sample.docx");
  const zip = unzipSync(output.bytes);
  const xml = strFromU8(zip["word/document.xml"]);
  expect(xml).toContain("Layout title");
  expect(xml).toContain("Landscape page");
  expect(xml).toContain("<w:txbxContent>");
  expect(xml).toContain("3366CC");
  expect(xml).toContain("margin-left:48pt");
  expect(xml).toContain('w:w="12240" w:h="15840"');
  expect(xml).toContain('w:w="15840" w:h="12240"');
  expect(zip["word/media/page-1.png"]?.length).toBeGreaterThan(100);
  const pixels = await page.evaluate(
    async (bytes) => {
      const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const color = (x: number, y: number) => [
        ...context.getImageData(Math.round(x * 1.5), Math.round(y * 1.5), 1, 1)
          .data,
      ];
      return { background: color(80, 230), removedText: color(52, 58) };
    },
    [...zip["word/media/page-1.png"]],
  );
  expect(pixels.background[2]).toBe(255);
  expect(pixels.background[0]).toBeLessThan(245);
  expect(pixels.removedText).toEqual([255, 255, 255, 255]);
  expect(failures).toEqual([]);
});

test("scans explain OCR and can be exported as page images in Word", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("editable");
  await choose(page, await samplePdf(true));
  await page.locator(".action-row .primary-button").click();
  await expect(page.locator(".error-banner")).toContainText("OCR");
  await expect(page.locator(".output-row")).toHaveCount(0);
  await page.locator("#pdf-word-mode").selectOption("appearance");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  const zip = unzipSync(output.bytes);
  await writeFile(test.info().outputPath("appearance.docx"), output.bytes);
  expect(strFromU8(zip["word/document.xml"])).toContain("<w:drawing>");
  expect(strFromU8(zip["word/document.xml"])).not.toContain("<w:txbxContent>");
  expect(
    Object.keys(zip).filter((name) => name.startsWith("word/media/")),
  ).toHaveLength(2);
  expect(
    Object.keys(zip).filter((name) => name.startsWith("word/media/")),
  ).toEqual(["word/media/page-1.png", "word/media/page-2.png"]);
});

test("editable Word protects diagonal, translucent and hidden OCR pages as images", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("editable");
  await choose(page, await specialTextPdf(), "special-text.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  const zip = unzipSync(output.bytes);
  const xml = strFromU8(zip["word/document.xml"]);
  expect(xml).toContain("Ordinary editable page");
  expect(xml.match(/<w:txbxContent>/g)).toHaveLength(1);
  expect(xml).not.toContain("Diagonal protected page");
  expect(xml).not.toContain("Translucent protected page");
  expect(xml).not.toContain("Hidden OCR protected page");
  for (const number of [2, 3, 4]) {
    const image = zip["word/media/page-" + number + ".png"];
    expect(image?.length).toBeGreaterThan(100);
    expect([...image.subarray(0, 8)]).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
  }
  await expect(page.locator(".conversion-warning")).toHaveCount(1);
  await expect(page.locator(".conversion-warning")).toContainText(
    "第 2, 3, 4 页",
  );
  await expect(page.locator(".conversion-warning")).toContainText(
    "文字不可编辑",
  );
});

test("text and JPEG conversions honor selected page ranges", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-text");
  await choose(page, await samplePdf());
  await page.locator("#pdf-ranges").fill("2");
  await page.locator(".action-row .primary-button").click();
  const text = await resultBytes(page);
  expect(text.name).toBe("sample.txt");
  expect(text.bytes.toString("utf8")).toContain("Landscape page");
  expect(text.bytes.toString("utf8")).not.toContain("Layout title");
  await page.getByRole("button", { name: "PDF 转图片", exact: true }).click();
  await page.locator("#pdf-ranges").fill("2");
  await page.locator("#pdf-image-type").selectOption("jpeg");
  await page.locator(".action-row .primary-button").click();
  const jpeg = await resultBytes(page);
  expect(jpeg.name).toBe("sample-page-002.jpg");
  expect([...jpeg.bytes.subarray(0, 3)]).toEqual([255, 216, 255]);
});

test("PDF text follows staggered columns between full width heading and footer", async ({
  page,
}) => {
  const fixture = await staggeredColumnPdf();
  await page.goto("/tools/pdf-to-text");
  await choose(page, fixture.pdf, "staggered-columns.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  await writeFile(
    test.info().outputPath("staggered-columns.txt"),
    output.bytes,
  );
  expect(output.name).toBe("staggered-columns.txt");
  expect(output.bytes.toString("utf8").trim().split(/\r?\n/)).toEqual(
    fixture.lines.map((line) => line.text),
  );
});

test("PDF text keeps mixed font sizes sharing a baseline on one line", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-text");
  await choose(page, await mixedSizeBaselinePdf(), "mixed-baseline.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  expect(output.name).toBe("mixed-baseline.txt");
  expect(output.bytes.toString("utf8").trim()).toBe("small LARGE\nnext line");
});

test("editable Word follows staggered columns while retaining each text box position", async ({
  page,
}) => {
  const fixture = await staggeredColumnPdf();
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("editable");
  await choose(page, fixture.pdf, "staggered-columns.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  await writeFile(
    test.info().outputPath("staggered-columns.docx"),
    output.bytes,
  );
  const xml = strFromU8(unzipSync(output.bytes)["word/document.xml"]);
  await writeFile(test.info().outputPath("document.xml"), xml);
  expect(output.name).toBe("staggered-columns.docx");
  const boxes = [
    ...xml.matchAll(/<v:rect\s[^>]*style="([^"]*)"[^>]*>([\s\S]*?)<\/v:rect>/g),
  ]
    .filter((match) => match[2].includes("<w:txbxContent>"))
    .map((match) => {
      const coordinates = match[1].match(
        /margin-left:([-\d.]+)pt;margin-top:([-\d.]+)pt;width:([\d.]+)pt;height:([\d.]+)pt/,
      );
      if (!coordinates) throw new Error("An editable text box has no position");
      return {
        text: documentText(match[2]),
        x: Number(coordinates[1]),
        y: Number(coordinates[2]),
        width: Number(coordinates[3]),
        height: Number(coordinates[4]),
      };
    });
  await writeFile(
    test.info().outputPath("positioned-text.json"),
    JSON.stringify(boxes, null, 2),
  );
  // Compare text elements in package order, tolerating PDF.js choosing to
  // split one source drawText call into several adjacent editable fragments.
  const compact = (text: string) => text.replace(/\s+/g, "");
  expect
    .soft(compact(boxes.map((box) => box.text).join(" ")))
    .toBe(compact(fixture.lines.map((line) => line.text).join(" ")));
  let positionedFragments = 0;
  for (const line of fixture.lines) {
    // Standard Helvetica's ascent is 0.718 em. PDF coordinates start at the
    // bottom of the page, while Word text boxes start at the glyph's top.
    const top = 800 - line.y - line.size * 0.718;
    const fragments = boxes
      .filter((box) => Math.abs(box.y - top) < 0.005)
      .sort((a, b) => a.x - b.x);
    positionedFragments += fragments.length;
    expect(fragments.length, line.text).toBeGreaterThan(0);
    expect(compact(fragments.map((box) => box.text).join(" ")), line.text).toBe(
      compact(line.text),
    );
    const left = Math.min(...fragments.map((box) => box.x));
    const right = Math.max(...fragments.map((box) => box.x + box.width));
    expect(left, line.text).toBeCloseTo(line.x, 2);
    expect(right - left, line.text).toBeCloseTo(line.width, 2);
    for (const box of fragments)
      expect(box.height, line.text).toBeCloseTo(line.size * 1.25, 2);
  }
  expect(positionedFragments).toBe(boxes.length);
});

test("Chinese embedded fonts survive PDF to editable Word and the mobile layout fits", async ({
  page,
  browser,
}) => {
  const source = await browser.newPage();
  await source.setContent(
    '<html lang="zh-CN"><style>body{font-family:SimSun,serif;font-size:14pt}h1{font-size:24pt;color:#2060b0}</style><h1>中文格式转换</h1><p>保留页面布局、字号和文字内容。</p><table border="1"><tr><td>姓名</td><td>金额</td></tr><tr><td>测试</td><td>100.00</td></tr></table>',
  );
  const pdf = await source.pdf({ format: "A4", printBackground: true });
  await source.close();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("editable");
  await choose(page, pdf, "中文样例.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page);
  const zip = unzipSync(output.bytes);
  const xml = strFromU8(zip["word/document.xml"]);
  expect(xml).toContain("中文格式转换");
  await writeFile(test.info().outputPath("chinese.docx"), output.bytes);
  await page.screenshot({
    path: test.info().outputPath("mobile.png"),
    fullPage: true,
  });
  expect(xml).toContain("姓名");
  expect(xml).toContain("100.00");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("clicking the active reorder mode preserves the current page order", async ({
  page,
}) => {
  await page.goto("/tools/pdf-reorder");
  await choose(page, await samplePdf());
  await expect(page.locator("#pdf-order")).toHaveValue("1, 2");
  await page.locator("#pdf-order").fill("2, 1");
  await page.getByRole("button", { name: "排序", exact: true }).click();
  await expect(page.locator("#pdf-order")).toHaveValue("2, 1");
});

test("file validation blocks conversion and mode changes discard the pending selection", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-word");
  const pdf = await samplePdf();
  await choose(page, pdf, "old.pdf");
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    let release!: () => void;
    let pendingRead: Promise<ArrayBuffer> | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Blob.prototype.arrayBuffer = function () {
      if (this.size > 1024) return original.call(this);
      pendingRead = gate.then(() => original.call(this));
      return pendingRead;
    };
    (
      window as unknown as { releasePdfHeader: () => Promise<void> }
    ).releasePdfHeader = async () => {
      Blob.prototype.arrayBuffer = original;
      release();
      await pendingRead;
    };
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: "new.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await expect(page.locator(".action-row .primary-button")).toBeDisabled();
  await page.getByRole("button", { name: "PDF 转文本", exact: true }).click();
  await expect(page.locator(".action-row .primary-button")).toBeEnabled();
  await page.evaluate(() =>
    (
      window as unknown as { releasePdfHeader: () => Promise<void> }
    ).releasePdfHeader(),
  );
  await expect(page.locator(".file-name").first()).toHaveText("old.pdf");
  await expect(page.locator(".output-row")).toHaveCount(0);
  await choose(page, pdf, "new.pdf");
  await page.locator(".action-row .primary-button").click();
  expect((await resultBytes(page)).name).toBe("new.txt");
});

test("real OCR extracts English from an image-only PDF through the OCR entry", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedTextPdf(browser);
  await writeFile(
    test.info().outputPath("english-scan.png"),
    fixture.screenshot,
  );
  const failures: string[] = [];
  const externalRequests: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      /^https?:$/.test(url.protocol) &&
      !["127.0.0.1", "localhost"].includes(url.hostname)
    )
      externalRequests.push(request.url());
  });
  await page.goto("/tools/pdf-ocr");
  await expect(page.locator("#pdf-use-ocr")).toBeChecked();
  await page.locator("#pdf-ocr-language").selectOption("eng");
  await choose(page, fixture.pdf, "english-scan.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page, 100_000);
  expect(output.name).toBe("english-scan.txt");
  const text = output.bytes.toString("utf8").replace(/\s+/g, " ");
  expect(text).toContain("LOCAL OCR TEST");
  expect(text).toContain("Invoice 48291");
  await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
  await expect(page.locator(".ocr-confidence")).toContainText(/\d+%/);
  expect(externalRequests).toEqual([]);
  expect(failures).toEqual([]);
});

test("real OCR Word contains positioned editable text without the scanned background", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedTextPdf(browser);
  await writeFile(
    test.info().outputPath("english-scan.png"),
    fixture.screenshot,
  );
  await writeFile(test.info().outputPath("source.pdf"), fixture.pdf);
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("ocr");
  await page.locator("#pdf-ocr-language").selectOption("eng");
  await choose(page, fixture.pdf, "editable-scan.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page, 100_000);
  await writeFile(test.info().outputPath("ocr.docx"), output.bytes);
  expect(output.name).toBe("editable-scan.docx");
  const archive = unzipSync(output.bytes);
  const xml = strFromU8(archive["word/document.xml"]);
  const text = documentText(xml);
  expect(text).toContain("LOCAL");
  expect(text).toContain("OCR");
  expect(text).toContain("TEST");
  expect(text).toContain("Invoice");
  expect(text).toContain("48291");
  expect(xml).toContain("<w:txbxContent>");
  expect(xml).toContain('w:w="12000" w:h="9000"');
  expect(
    Object.keys(archive).filter((name) => name.startsWith("word/media/")),
  ).toEqual([]);
  expect(xml).not.toContain("<v:imagedata");
  expect(xml).not.toContain("<w:drawing>");
  // The screenshot's first text line starts at x=100px,y=120px in a
  // 1200x900px image placed on a 600x450pt PDF page.
  const positions = [
    ...xml.matchAll(
      /margin-left:([-\d.]+)pt;margin-top:([-\d.]+)pt;width:([\d.]+)pt;height:([\d.]+)pt/g,
    ),
  ].map((match) => ({
    x: Number(match[1]),
    y: Number(match[2]),
    width: Number(match[3]),
    height: Number(match[4]),
  }));
  expect(
    positions.some(
      (box) => box.x >= 45 && box.x <= 60 && box.y >= 55 && box.y <= 90,
    ),
  ).toBe(true);
  expect(
    positions.every(
      (box) =>
        box.x >= 0 &&
        box.x + box.width <= 600 &&
        box.y >= 0 &&
        box.y + box.height <= 450,
    ),
  ).toBe(true);
  await expect(page.locator(".conversion-warning")).toContainText(/OCR/i);
});

test("real OCR layout Word replaces safe scanned text and retains chart pixels", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedGraphicsPdf(browser);
  await writeFile(
    test.info().outputPath("graphics-scan.png"),
    fixture.screenshot,
  );
  await writeFile(test.info().outputPath("source.pdf"), fixture.pdf);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("ocr-layout");
  await page.locator("#pdf-ocr-language").selectOption("eng");
  await choose(page, fixture.pdf, "graphics-scan.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page, 100_000);
  await writeFile(test.info().outputPath("ocr-layout.docx"), output.bytes);
  expect(output.name).toBe("graphics-scan.docx");
  const archive = unzipSync(output.bytes);
  const xml = strFromU8(archive["word/document.xml"]);
  const text = documentText(xml);
  // The pinned model reads this large Arial title reliably, and its glyphs
  // pass conservative cleaning. Do not allow an all-raster export to pass.
  for (const word of ["LOCAL", "OCR", "TEST"])
    expect(
      text.match(new RegExp("\\b" + word + "\\b", "g")) ?? [],
    ).toHaveLength(1);
  expect(xml).toContain("<w:txbxContent>");
  expect(
    Object.keys(archive).filter((name) => name.startsWith("word/media/")),
  ).toEqual(["word/media/page-1.png"]);
  const background = archive["word/media/page-1.png"];
  await writeFile(test.info().outputPath("cleaned-background.png"), background);
  const regions = await compareScanRegions(
    page,
    fixture.screenshot,
    background,
  );
  await writeFile(
    test.info().outputPath("raster-regions.json"),
    JSON.stringify({ recognized: text, ...regions }, null, 2),
  );
  expect(regions.firstLine.originalInkPixels).toBeGreaterThan(3_000);
  expect(regions.invoice.originalInkPixels).toBeGreaterThan(2_000);
  // The complete original glyph areas must be paper, including antialiasing.
  expect(regions.firstLine.exportedInkPixels).toBe(0);
  // The thin numeral in the invoice can trigger conservative preservation.
  // Whichever path is used, its original pixels and editable text must never
  // coexist, and a retained line must remain completely unchanged.
  const editableInvoice = text.includes("Invoice");
  if (editableInvoice) {
    for (const word of ["Invoice", "48291"])
      expect(
        text.match(new RegExp("\\b" + word + "\\b", "g")) ?? [],
      ).toHaveLength(1);
    expect(regions.invoice.exportedInkPixels).toBe(0);
  } else {
    expect(text).not.toContain("48291");
    expect(regions.invoice.changedPixels).toBe(0);
    const preservedWarning = page
      .locator(".conversion-warning")
      .filter({ hasText: "无法与背景安全分离" });
    await expect(preservedWarning).toContainText("第 1 页");
    await expect(preservedWarning).toContainText("这些文字不可编辑");
    await expect(preservedWarning).toContainText("未在原文字上叠加识别文字");
  }
  expect(regions.chart.originalInkPixels).toBeGreaterThan(80_000);
  expect(regions.chart.changedPixels).toBe(0);
  await expect(
    page.locator(".conversion-warning").filter({ hasText: "保留扫描图形" }),
  ).toHaveCount(1);
  expect(failures).toEqual([]);
});

test("real OCR layout Word preserves text on a complex background without an editable duplicate", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedGraphicsPdf(browser, true);
  await writeFile(
    test.info().outputPath("gradient-scan.png"),
    fixture.screenshot,
  );
  await writeFile(test.info().outputPath("source.pdf"), fixture.pdf);
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("ocr-layout");
  await page.locator("#pdf-ocr-language").selectOption("eng");
  await choose(page, fixture.pdf, "gradient-scan.pdf");
  await page.locator(".action-row .primary-button").click();
  const output = await resultBytes(page, 100_000);
  await writeFile(test.info().outputPath("ocr-layout.docx"), output.bytes);
  const archive = unzipSync(output.bytes);
  const xml = strFromU8(archive["word/document.xml"]);
  const text = documentText(xml);
  expect(text).toContain("LOCAL");
  expect(text).toContain("OCR");
  expect(text).toContain("TEST");
  expect(text).not.toContain("Invoice");
  expect(text).not.toContain("48291");
  expect(xml).toContain("<w:txbxContent>");
  expect(
    Object.keys(archive).filter((name) => name.startsWith("word/media/")),
  ).toEqual(["word/media/page-1.png"]);
  const background = archive["word/media/page-1.png"];
  await writeFile(
    test.info().outputPath("preserved-background.png"),
    background,
  );
  const regions = await compareScanRegions(
    page,
    fixture.screenshot,
    background,
  );
  await writeFile(
    test.info().outputPath("raster-regions.json"),
    JSON.stringify({ recognized: text, ...regions }, null, 2),
  );
  expect(regions.firstLine.originalInkPixels).toBeGreaterThan(3_000);
  expect(regions.firstLine.exportedInkPixels).toBe(0);
  expect(regions.invoice.originalInkPixels).toBeGreaterThan(100_000);
  expect(regions.invoice.changedPixels).toBe(0);
  expect(regions.chart.changedPixels).toBe(0);
  const preservedWarning = page
    .locator(".conversion-warning")
    .filter({ hasText: "无法与背景安全分离" });
  await expect(preservedWarning).toHaveCount(1);
  await expect(preservedWarning).toContainText("第 1 页");
  await expect(preservedWarning).toContainText("这些文字不可编辑");
  await expect(preservedWarning).toContainText("未在原文字上叠加识别文字");
});

for (const fixtureFont of [
  { font: "simsun", label: "SimSun", allowedErrors: 0 },
  { font: "yahei", label: "Microsoft YaHei", allowedErrors: 1 },
] as const) {
  test(
    "real Chinese OCR quality baseline for " + fixtureFont.label + " scan",
    async ({ page, browser }) => {
      test.setTimeout(150_000);
      const fixture = await scannedTextPdf(browser, true, fixtureFont.font);
      await writeFile(
        test.info().outputPath("chinese-scan.png"),
        fixture.screenshot,
      );
      await page.goto("/tools/pdf-ocr");
      await page.locator("#pdf-ocr-language").selectOption("chi_sim+eng");
      await choose(page, fixture.pdf, "中文扫描.pdf");
      const started = performance.now();
      await page.locator(".action-row .primary-button").click();
      await expect(page.locator(".output-row")).toHaveCount(1, {
        timeout: 130_000,
      });
      const conversionMs = Math.round(performance.now() - started);
      const output = await resultBytes(page);
      expect(output.name).toBe("中文扫描.txt");
      const text = output.bytes.toString("utf8").replace(/\s+/g, "");
      const expected = "中文测试文件转换OCR48291";
      const errors = characterErrors(text, expected);
      const confidence = await page.locator(".ocr-score-list li").innerText();
      await writeFile(
        test.info().outputPath("ocr-quality.json"),
        JSON.stringify(
          {
            font: fixtureFont.label,
            expected,
            recognized: text,
            characterErrors: errors,
            characterErrorRate: errors / [...expected].length,
            confidence,
            conversionMs,
          },
          null,
          2,
        ),
      );
      // This short, clean scan is a quality baseline, not a claim of perfect OCR.
      // The pinned model previously read YaHei 转 as 苇 (one error in 16 characters).
      expect(errors).toBeLessThanOrEqual(fixtureFont.allowedErrors);
      expect(text).toContain("中文测试");
      expect(text).toContain("OCR48291");
      await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
      await expect(page.locator(".ocr-confidence")).toContainText(/\d+%/);
    },
  );
}

test("cancelling OCR terminates its worker while language initialization is pending", async ({
  page,
}) => {
  await trackOcrWorkers(page);
  let languageRequested = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/ocr/lang/eng.traineddata", async (route) => {
    languageRequested = true;
    await held;
    await route.abort().catch(() => undefined);
  });
  try {
    await page.goto("/tools/pdf-ocr");
    await page.locator("#pdf-ocr-language").selectOption("eng");
    await choose(page, await samplePdf(true), "cancel-scan.pdf");
    await page.locator(".action-row .primary-button").click();
    await expect.poll(() => languageRequested, { timeout: 30_000 }).toBe(true);
    expect(await ocrWorkerState(page)).toEqual({ created: 1, terminated: 0 });
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect
      .poll(() => ocrWorkerState(page))
      .toEqual({ created: 1, terminated: 1 });
    await expect(page.locator(".action-row .primary-button")).toBeEnabled();
    await expect(page.locator(".output-row")).toHaveCount(0);
    await expect(page.locator(".error-banner")).toHaveCount(0);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("failed OCR language initialization reports the resource error and terminates its worker", async ({
  page,
}) => {
  await trackOcrWorkers(page);
  await page.route("**/ocr/lang/eng.traineddata", (route) =>
    route.fulfill({ status: 404, body: "Not found" }),
  );
  await page.goto("/tools/pdf-ocr");
  await page.locator("#pdf-ocr-language").selectOption("eng");
  await choose(page, await samplePdf(true), "missing-language.pdf");
  await page.locator(".action-row .primary-button").click();
  await expect(page.locator(".error-banner")).toContainText(
    "无法加载文字识别资源",
    { timeout: 30_000 },
  );
  await expect
    .poll(() => ocrWorkerState(page))
    .toEqual({ created: 1, terminated: 1 });
  await expect(page.locator(".action-row .primary-button")).toBeEnabled();
  await expect(page.locator(".output-row")).toHaveCount(0);
});
