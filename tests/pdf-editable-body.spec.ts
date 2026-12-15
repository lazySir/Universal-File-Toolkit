import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  PDFDocument,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  PDFString,
  StandardFonts,
  clipEvenOdd,
  endMarkedContent,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setStrokingRgbColor,
  setTextRenderingMode,
  TextRenderingMode,
} from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";

const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

async function convertDefault(
  page: Page,
  source: Uint8Array,
  name: string,
  language?: "eng" | "chi_sim+eng",
) {
  await page.goto("/tools/pdf-to-word");
  if (language) await page.locator("#pdf-ocr-language").selectOption(language);
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(source),
  });
  await expect(page.locator(".file-name").first()).toHaveText(name);
  await page.locator(".action-row .primary-button").click();
  await expect(
    page.locator(".output-row").or(page.locator(".error-banner")),
  ).toHaveCount(1, {
    timeout: 100_000,
  });
  const error = page.locator(".error-banner");
  if (await error.count()) throw new Error(await error.innerText());
  const pending = page.waitForEvent("download");
  await page.locator(".download-button").click();
  const download = await pending;
  const path = await download.path();
  if (!path) throw new Error("No Word download path");
  const output = await readFile(path);
  await writeFile(test.info().outputPath("source.pdf"), source);
  await writeFile(test.info().outputPath(download.suggestedFilename()), output);
  const archive = unzipSync(output);
  const xml = strFromU8(archive["word/document.xml"]);
  await writeFile(test.info().outputPath("document.xml"), xml);
  const structure = await page.evaluate(
    ({ xml, ns }) => {
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const body = doc.getElementsByTagNameNS(ns, "body")[0];
      const text = (element: Element) =>
        [...element.getElementsByTagNameNS(ns, "t")]
          .map((run) => run.textContent)
          .join("");
      const paragraphs = [...body.children]
        .filter(
          (element) => element.namespaceURI === ns && element.localName === "p",
        )
        .map(text)
        .filter(Boolean);
      const cells = [...doc.getElementsByTagNameNS(ns, "tc")].map(text);
      const textboxes = doc.getElementsByTagNameNS(ns, "txbxContent").length;
      return {
        malformed: doc.getElementsByTagName("parsererror").length > 0,
        paragraphs,
        cells,
        text: [...paragraphs, ...cells].join("\n"),
        textboxes,
        tables: doc.getElementsByTagNameNS(ns, "tbl").length,
        rows: doc.getElementsByTagNameNS(ns, "tr").length,
        inlineImages: doc.getElementsByTagNameNS(
          "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
          "inline",
        ).length,
        anchoredImages: doc.getElementsByTagNameNS(
          "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
          "anchor",
        ).length,
      };
    },
    { xml, ns: WORD_NS },
  );
  await writeFile(
    test.info().outputPath("body-structure.json"),
    JSON.stringify(structure, null, 2),
  );
  expect(structure.malformed).toBe(false);
  expect(structure.textboxes).toBe(0);
  expect(xml).not.toContain("<v:textbox");
  expect(xml).not.toContain("<v:imagedata");
  await expect(page.locator("#pdf-word-mode")).toHaveValue("smart");
  return { archive, xml, structure };
}

function media(archive: Record<string, Uint8Array>) {
  return Object.keys(archive).filter((name) => name.startsWith("word/media/"));
}

test("default Word preserves native body, table and illustration from a real Word PDF", async ({
  page,
}) => {
  const source = await readFile(
    new URL("./fixtures/word-generated-report.pdf", import.meta.url),
  );
  const { archive, structure, xml } = await convertDefault(
    page,
    source,
    "word-generated-report.pdf",
  );
  expect(structure.paragraphs).toContain("文件处理工具项目进展报告");
  expect(structure.text).toContain(
    "原文可以选中复制，因此转换时应优先使用已有文字，避免不必要的识别误差。",
  );
  expect(structure.paragraphs).toContain(
    "A converted document must contain real paragraphs. This report checks text copied from a PDF exported by Microsoft Word, rather than text created only by a PDF test library. Readers should be able to replace a word in this paragraph and save the change.",
  );
  expect(structure.text.match(/48291/g)).toHaveLength(1);
  expect(structure.tables).toBe(1);
  expect(xml).toContain("<w:tblBorders>");
  expect(structure.rows).toBe(4);
  expect(structure.cells).toEqual([
    "项目",
    "数量",
    "金额",
    "文档转换",
    "12",
    "480.00",
    "图片处理",
    "8",
    "160.00",
    "合计",
    "20",
    "640.00",
  ]);
  expect(structure.inlineImages).toBe(1);
  expect(structure.anchoredImages).toBe(0);
  expect(media(archive)).toHaveLength(1);
  expect(media(archive).some((name) => /page-\d/.test(name))).toBe(false);
  await expect(page.locator(".ocr-score-list li")).toHaveCount(0);
});

test("default Word keeps a ruled text table editable when borders follow the text", async ({
  page,
}) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const source = pdf.addPage([612, 792]);
  const text = (value: string, x: number, y: number) =>
    source.drawText(value, { x, y, size: 12, font });
  text("Review notes", 48, 730);
  text("Assignments", 48, 670);
  text("Status", 410, 670);
  text("Design", 48, 630);
  text("Alice", 190, 630);
  text("In progress", 410, 630);
  text("Review", 48, 590);
  text("Bob", 190, 590);
  text("Carol", 190, 550);
  text("Ready", 410, 550);
  text("End of notes", 48, 475);
  // A merged header, a vertically merged label and one genuinely empty cell.
  const line = (x: number, y: number, x2: number, y2: number) =>
    source.drawLine({
      start: { x, y },
      end: { x: x2, y: y2 },
      thickness: 0.75,
    });
  for (const y of [695, 655, 615, 575, 535])
    line(y === 575 ? 180 : 40, y, 560, y);
  for (const x of [40, 180, 400, 560]) line(x, 535, x, x === 180 ? 655 : 695);
  const { archive, structure, xml } = await convertDefault(
    page,
    await pdf.save(),
    "ruled-assignments.pdf",
  );
  await expect(page.locator(".ocr-score-list li")).toHaveCount(0);
  expect(structure.paragraphs).toEqual(["Review notes", "End of notes"]);
  expect(structure.tables).toBe(1);
  expect(structure.rows).toBe(4);
  expect(structure.cells).toEqual([
    "Assignments",
    "Status",
    "Design",
    "Alice",
    "In progress",
    "Review",
    "Bob",
    "",
    "",
    "Carol",
    "Ready",
  ]);
  expect(xml).toContain('<w:gridSpan w:val="2"/>');
  expect(xml).toContain('<w:vMerge w:val="restart"/>');
  expect(xml).toContain('<w:vMerge w:val="continue"/>');
  expect(xml).toContain("<w:tblBorders>");
  expect(xml.indexOf("Review notes")).toBeLessThan(xml.indexOf("<w:tbl>"));
  expect(xml.indexOf("</w:tbl>")).toBeLessThan(xml.indexOf("End of notes"));
  expect(media(archive)).toHaveLength(0);
});

test("default Word ignores a grid covered before the visible text is drawn", async ({
  page,
}) => {
  const pdf = await PDFDocument.create();
  const source = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const x of [40, 260, 480])
    source.drawLine({ start: { x, y: 500 }, end: { x, y: 600 } });
  for (const y of [500, 550, 600])
    source.drawLine({ start: { x: 40, y }, end: { x: 480, y } });
  source.drawRectangle({
    x: 30,
    y: 490,
    width: 460,
    height: 120,
    color: rgb(1, 1, 1),
  });
  const words = ["North", "East", "South", "West"];
  words.forEach((text, i) =>
    source.drawText(text, {
      x: 55 + (i % 2) * 220,
      y: i < 2 ? 570 : 520,
      font,
      size: 12,
    }),
  );
  const { structure } = await convertDefault(
    page,
    await pdf.save(),
    "covered-grid.pdf",
  );
  await expect(page.locator(".ocr-score-list li")).toHaveCount(0);
  expect(structure.tables).toBe(0);
  for (const word of words) expect(structure.text.split(word)).toHaveLength(2);
});

async function extractedPageText(page: Page, source: Uint8Array) {
  return page.evaluate(
    async (bytes) => {
      const loader = "/src/lib/pdfjs-loader.ts";
      const { pdfjsApi, pdfDocumentOptions } = await import(loader);
      const api = await pdfjsApi();
      const loading = api.getDocument(
        pdfDocumentOptions(new Uint8Array(bytes).buffer),
      );
      try {
        const pdf = await loading.promise;
        const result: string[] = [];
        for (let number = 1; number <= pdf.numPages; number++) {
          const sourcePage = await pdf.getPage(number);
          const content = await sourcePage.getTextContent();
          result.push(
            content.items
              .map((item: { str?: string }) => item.str ?? "")
              .join(""),
          );
          sourcePage.cleanup();
        }
        return result;
      } finally {
        await loading.destroy();
      }
    },
    [...source],
  );
}

async function scannedTextPdf(
  browser: Browser,
  chinese = false,
  withPanels = false,
) {
  const source = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    deviceScaleFactor: 1,
  });
  try {
    await source.setContent(`<!doctype html><html lang="${chinese ? "zh-CN" : "en"}"><style>
      html,body{margin:0;width:1200px;height:900px;background:white;color:#000}
      main{position:absolute;left:100px;top:120px;font:64px/1.6 ${chinese ? 'SimSun,"Microsoft YaHei",serif' : "Arial,sans-serif"}}
      p{margin:0 0 36px}</style><main>${chinese ? "<p>中文测试 文件转换</p><p>OCR 48291</p>" : "<p>LOCAL OCR TEST</p><p>Invoice 48291</p>"}</main></html>`);
    await source.evaluate(() => document.fonts.ready);
    if (withPanels) {
      await source.evaluate(() => {
        for (const top of [450, 680]) {
          const canvas = document.createElement("canvas");
          canvas.width = 400;
          canvas.height = 160;
          canvas.style.cssText = `position:absolute;left:100px;top:${top}px`;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#eff6ff";
          ctx.fillRect(0, 0, 400, 160);
          ctx.fillStyle = "#4169e1";
          ctx.fillRect(80, 75, 60, 65);
          ctx.fillStyle = "#008080";
          ctx.fillRect(175, 50, 60, 90);
          ctx.fillStyle = "#ffa500";
          ctx.fillRect(270, 20, 60, 120);
          document.body.append(canvas);
        }
      });
    }
    const screenshot = await source.screenshot({ type: "png" });
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(screenshot);
    const page = pdf.addPage([600, 450]);
    page.drawImage(image, { x: 0, y: 0, width: 600, height: 450 });
    if (withPanels) {
      // The top chart is completely covered. The last bar of the lower chart is blacked out.
      page.drawRectangle({
        x: 45,
        y: 140,
        width: 210,
        height: 90,
        color: rgb(1, 1, 1),
      });
      page.drawRectangle({
        x: 180,
        y: 35,
        width: 40,
        height: 70,
        color: rgb(0, 0, 0),
      });
    }
    return { pdf: await pdf.save(), screenshot };
  } finally {
    await source.close();
  }
}

async function scannedTablePdf(
  browser: Browser,
  chinese: boolean,
  {
    aside,
    gaps,
    skew,
    entries,
  }: {
    aside?: string[];
    gaps?: boolean;
    skew?: number;
    entries?: string[][];
  } = {},
) {
  const width = aside ? 2150 : 1500;
  const title = chinese ? "文件处理报告" : "Project report";
  const rows =
    entries ??
    (chinese
      ? [
          ["项目", "负责人", "状态"],
          ["设计", "王明", "完成"],
          ["测试", "李华", ""],
          ["开发", "张文", "进行中"],
        ]
      : [
          ["Project", "Owner", "Status"],
          ["Design", "Alice", "Ready"],
          ["Testing", "Bob", ""],
          ["Support", "Carol", "Open"],
        ]);
  const source = await browser.newPage({
    viewport: { width, height: 1100 },
    deviceScaleFactor: 1,
  });
  let screenshot: Buffer;
  try {
    await source.setContent(`<!doctype html><html lang="${chinese ? "zh-CN" : "en"}"><style>
        body{margin:100px;color:black;background:white;font:46px/1.3 ${chinese ? 'SimSun,"Microsoft YaHei",serif' : "Arial,sans-serif"}}
        table{width:1300px;border-collapse:collapse;table-layout:fixed;margin:70px 0}
        td{border:4px solid #222;height:140px;padding:0 36px}td:first-child{width:450px}
        aside{position:absolute;left:1530px;top:315px;line-height:2}
        </style>${title}<table>${rows.map((row) => `<tr>${row.map((value) => `<td>${value}</td>`).join("")}</tr>`).join("")}</table>Report 48291${aside ? `<aside>${aside.join("<br>")}</aside>` : ""}</html>`);
    await source.evaluate(() => document.fonts.ready);
    if (gaps) {
      // Remove two pixels along each of two perpendicular rules, away from the crossing.
      await source.evaluate(() => {
        const cell = document.querySelector("tr:nth-child(3) td:nth-child(2)")!;
        const { left, top, width, height } = cell.getBoundingClientRect();
        for (const [x, y, w, h] of [
          [left - 4, top + height / 2, 8, 2],
          [left + width / 2, top - 4, 2, 8],
        ]) {
          const mark = document.createElement("div");
          mark.style.cssText = `position:absolute;left:${Math.round(x)}px;top:${Math.round(y)}px;width:${w}px;height:${h}px;background:white`;
          document.body.append(mark);
        }
      });
    }
    screenshot = await source.screenshot({ type: "png" });
    if (skew) {
      const rotated = await source.evaluate(
        async ({ data, degrees }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = document.createElement("canvas");
          const w = (canvas.width = image.width);
          const h = (canvas.height = image.height);
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, w, h);
          ctx.translate(w / 2, h / 2);
          ctx.rotate((degrees * Math.PI) / 180);
          ctx.drawImage(image, -w / 2, -h / 2);
          return canvas.toDataURL().split(",")[1];
        },
        { data: screenshot.toString("base64"), degrees: skew },
      );
      screenshot = Buffer.from(rotated, "base64");
    }
  } finally {
    await source.close();
  }
  await writeFile(test.info().outputPath("source-scan.png"), screenshot);
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(screenshot);
  pdf
    .addPage([width / 2.5, 440])
    .drawImage(image, { x: 0, y: 0, width: width / 2.5, height: 440 });
  const bytes = await pdf.save();
  return { bytes, title, rows };
}

test("rotation at intersections does not split or duplicate a scan rule", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-word");
  const cells = await page.evaluate(async () => {
    const loader = "/src/lib/scanned-table.ts";
    const { findScannedGrid } = await import(loader);
    const paper = { width: 600, height: 440 };
    const source = document.createElement("canvas"),
      copy = document.createElement("canvas");
    const w = (source.width = copy.width = 1500),
      h = (source.height = copy.height = 1100);
    const pen = source.getContext("2d")!,
      ctx = copy.getContext("2d", { willReadFrequently: true })!;
    return [
      [4, -1],
      [4, 1.2],
      [3, -0.8],
      [5, -1],
    ].map(([size, angle]) => {
      pen.fillStyle = "white";
      pen.fillRect(0, 0, w, h);
      pen.fillStyle = "#222";
      for (const x of [100, 626, 1011, 1396])
        pen.fillRect(x, 230, size, 576 + size);
      for (const y of [230, 374, 518, 662, 806])
        pen.fillRect(100, y, 1296 + size, size);
      for (let i = 0; i < 12; i++)
        if (i !== 8)
          pen.fillRect(
            [154, 680, 1065][i % 3],
            275 + Math.floor(i / 3) * 144,
            18,
            25,
          );
      ctx.save();
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, w, h);
      ctx.translate(w / 2, h / 2);
      ctx.rotate((angle * Math.PI) / 180);
      ctx.drawImage(source, -w / 2, -h / 2);
      ctx.restore();
      const scan = findScannedGrid(
        ctx.getImageData(0, 0, w, h),
        paper,
        undefined,
        true,
      );
      return scan && [scan.xs.length, scan.ys.length, ...scan.occupied];
    });
  });
  expect(cells).toEqual(
    Array(4).fill([4, 5, 0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11]),
  );
});

for (const sample of ["en", "zh", "en-gaps", "zh-gaps", "en-skew", "zh-skew"]) {
  const chinese = sample.startsWith("zh");
  const language = chinese ? "chi_sim+eng" : "eng";
  const gaps = sample.endsWith("-gaps");
  const skew = sample.endsWith("-skew") ? (chinese ? -1.2 : 1.5) : 0;
  const condition = gaps
    ? " and small gaps"
    : skew
      ? ` with skew ${skew}°`
      : "";
  test(`default Word rebuilds an image-only table with a blank cell (${language})${condition}`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);
    const { bytes, title, rows } = await scannedTablePdf(browser, chinese, {
      gaps,
      skew,
    });
    await page.goto("/tools/pdf-to-word");
    expect(await extractedPageText(page, bytes)).toEqual([""]);
    const { archive, xml, structure } = await convertDefault(
      page,
      bytes,
      `scan-table-${sample}.pdf`,
      language,
    );
    expect(structure.tables).toBe(1);
    expect(structure.rows).toBe(4);
    expect(structure.cells).toEqual(rows.flat());
    expect(structure.paragraphs).toEqual([title, "Report 48291"]);
    await expect(
      page.locator(".conversion-warning").filter({ hasText: "扫描表格" }),
    ).toHaveCount(0);
    const table = xml.slice(xml.indexOf("<w:tbl>"), xml.indexOf("</w:tbl>"));
    const sizes = [...table.matchAll(/<w:sz w:val="(\d+)"\/>/g)].map(
      (m) => m[1],
    );
    expect(sizes).toHaveLength(12);
    expect(new Set(sizes).size).toBe(1);
    expect(xml.indexOf(title)).toBeLessThan(xml.indexOf("<w:tbl>"));
    expect(xml.indexOf("Report 48291")).toBeGreaterThan(
      xml.indexOf("</w:tbl>"),
    );
    expect(xml).toContain("<w:tblBorders>");
    expect(media(archive)).toEqual([]);
    await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
  });
}

for (const chinese of [false, true]) {
  const language = chinese ? "chi_sim+eng" : "eng";
  test(`default Word keeps names, reference numbers and signed amounts in their columns (${language})`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);
    const entries = [
      chinese ? ["姓名", "编号", "金额"] : ["Name", "Reference", "Amount"],
      [chinese ? "王明" : "Alice", "00482", "1,250.00"],
      [chinese ? "李华" : "Bob", "00351", "-48.50"],
      [chinese ? "张文" : "Carol", "00724", ""],
    ];
    const { bytes, title } = await scannedTablePdf(browser, chinese, {
      entries,
    });
    await page.goto("/tools/pdf-to-word");
    expect(await extractedPageText(page, bytes)).toEqual([""]);
    const { archive, structure } = await convertDefault(
      page,
      bytes,
      `scan-ledger-${chinese ? "zh" : "en"}.pdf`,
      language,
    );
    expect(structure.cells).toEqual(entries.flat());
    expect(structure.tables).toBe(1);
    expect(structure.rows).toBe(4);
    expect(structure.paragraphs).toEqual([title, "Report 48291"]);
    expect(media(archive)).toEqual([]);
    await expect(
      page.locator(".conversion-warning").filter({ hasText: "扫描表格" }),
    ).toHaveCount(0);
  });
}

test("default Word keeps adjacent prose once and flags the scanned table page", async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const note = ["Review notes", "Contact Sam", "Due Friday"];
  const { bytes, title } = await scannedTablePdf(browser, false, {
    aside: note,
  });
  await page.goto("/tools/pdf-to-word");
  expect(await extractedPageText(page, bytes)).toEqual([""]);
  const { structure } = await convertDefault(
    page,
    bytes,
    "scan-table-aside.pdf",
    "eng",
  );
  expect(structure.tables).toBe(0);
  expect(structure.text.indexOf(note[0])).toBeLessThan(
    structure.text.indexOf(note[1]),
  );
  expect(structure.text.indexOf(note[1])).toBeLessThan(
    structure.text.indexOf(note[2]),
  );
  for (const text of [title, ...note, "Report 48291"])
    expect(structure.text.split(text)).toHaveLength(2);
  await expect(
    page.locator(".conversion-warning").filter({ hasText: "扫描表格" }),
  ).toHaveText(
    "第 1 页的扫描表格未能可靠还原，已保留整页识别结果。请对照原件检查漏字和数字错位。",
  );
});

test("default Word recovers amounts and the chart from a rasterized Word report", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const source = await readFile(
    new URL("./fixtures/word-generated-report.pdf", import.meta.url),
  );
  await page.goto("/tools/pdf-to-word");
  const { url, width, height } = await page.evaluate(
    async (bytes) => {
      const loader = "/src/lib/pdfjs-loader.ts";
      const { pdfjsApi, pdfDocumentOptions } = await import(loader);
      const api = await pdfjsApi();
      const loading = api.getDocument(
        pdfDocumentOptions(new Uint8Array(bytes).buffer),
      );
      try {
        const original = await (await loading.promise).getPage(1);
        const viewport = original.getViewport({ scale: 3 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await original.render({ canvas, viewport }).promise;
        return {
          url: canvas.toDataURL("image/png"),
          width: canvas.width / 3,
          height: canvas.height / 3,
        };
      } finally {
        await loading.destroy();
      }
    },
    [...source],
  );
  const png = Buffer.from(url.split(",")[1], "base64");
  await writeFile(test.info().outputPath("source-scan.png"), png);
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(png);
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  const bytes = await pdf.save();
  expect(await extractedPageText(page, bytes)).toEqual([""]);
  const { archive, structure, xml } = await convertDefault(
    page,
    bytes,
    "scan-table-report.pdf",
  );
  expect(structure.tables).toBe(1);
  expect(structure.cells).toEqual([
    "项目",
    "数量",
    "金额",
    "文档转换",
    "12",
    "480.00",
    "图片处理",
    "8",
    "160.00",
    "合计",
    "20",
    "640.00",
  ]);
  expect(xml).toContain("<w:tblBorders>");
  expect(structure.text.match(/480\.00/g)).toHaveLength(1);
  expect(structure.text.replace(/\s/g, "")).toContain(
    "文件处理工具项目进展报告",
  );
  expect(structure.inlineImages).toBe(1);
  expect(structure.anchoredImages).toBe(0);
  expect(media(archive)).toHaveLength(1);
  expect(structure.text.match(/原始独立插图/g)).toHaveLength(1);
  expect(xml.indexOf("<wp:inline")).toBeGreaterThan(xml.indexOf("原文插图"));
  expect(xml.indexOf("<wp:inline")).toBeLessThan(xml.indexOf("原始独立插图"));
  // The full scan is 1787 × 2526. Only the tinted panel and its three bars belong here.
  const chart = await page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const { width, height } = bitmap;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const sample = (x: number, y: number) => [
        ...ctx.getImageData(Math.floor(width * x), Math.floor(height * y), 1, 1)
          .data,
      ];
      return {
        width,
        height,
        colors: [
          sample(0.1, 0.1),
          sample(0.2, 0.83),
          sample(0.44, 0.7),
          sample(0.67, 0.5),
        ],
      };
    },
    [...archive[media(archive)[0]]],
  );
  expect(Math.abs(chart.width - 750)).toBeLessThanOrEqual(3);
  expect(Math.abs(chart.height - 422)).toBeLessThanOrEqual(3);
  expect(chart.colors).toEqual([
    [239, 246, 255, 255],
    [65, 105, 225, 255],
    [0, 128, 128, 255],
    [255, 165, 0, 255],
  ]);
});

test("default Word contains editable body paragraphs and a native numeric table", async ({
  page,
}) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const source = pdf.addPage([612, 792]);
  source.drawText("Editable report", { x: 40, y: 740, size: 20, font });
  source.drawText("First sentence continues", {
    x: 40,
    y: 700,
    size: 12,
    font,
  });
  source.drawText("on the next source line.", {
    x: 40,
    y: 684,
    size: 12,
    font,
  });
  for (let row = 0; row < 3; row++) {
    source.drawText(["Product", "Apples", "Oranges"][row], {
      x: 40,
      y: 610 - row * 20,
      size: 12,
      font,
    });
    source.drawText(["Count", "3", "12"][row], {
      x: 300,
      y: 610 - row * 20,
      size: 12,
      font,
    });
  }
  const { archive, structure } = await convertDefault(
    page,
    await pdf.save(),
    "native-body.pdf",
  );
  expect(structure.paragraphs).toContain(
    "First sentence continues on the next source line.",
  );
  expect(structure.tables).toBe(1);
  expect(structure.rows).toBe(3);
  expect(structure.cells).toEqual([
    "Product",
    "Count",
    "Apples",
    "3",
    "Oranges",
    "12",
  ]);
  expect(media(archive)).toEqual([]);
});

test("default Word retains Chinese body text and only the real inline illustration", async ({
  page,
  browser,
}) => {
  const source = await browser.newPage();
  let chinese: Buffer;
  try {
    await source.setContent(
      '<!doctype html><html lang="zh-CN"><style>body{font-family:SimSun,serif;font-size:12pt;line-height:16pt}h1{font-size:20pt}</style><h1>中文编辑测试</h1><p>第一行中文内容<br>第二行连续编辑</p></html>',
    );
    await source.evaluate(() => document.fonts.ready);
    chinese = await source.pdf({ format: "A4" });
  } finally {
    await source.close();
  }
  await page.goto("/tools/pdf-to-word");
  const illustration = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 64;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2060a0";
    context.fillRect(0, 0, 96, 64);
    context.fillStyle = "#e4aa35";
    context.fillRect(48, 0, 48, 64);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const pdf = await PDFDocument.load(chinese);
  pdf
    .getPage(0)
    .drawImage(await pdf.embedPng(Buffer.from(illustration, "base64")), {
      x: 60,
      y: 450,
      width: 144,
      height: 96,
    });
  const { archive, structure } = await convertDefault(
    page,
    await pdf.save(),
    "chinese-illustration.pdf",
  );
  expect(structure.paragraphs).toContain("中文编辑测试");
  expect(structure.text.replace(/\s+/g, "")).toContain(
    "第一行中文内容第二行连续编辑",
  );
  expect(media(archive)).toHaveLength(1);
  expect(structure.inlineImages).toBe(1);
  expect(structure.anchoredImages).toBe(0);
  const image = await page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const sample = (fraction: number) => [
        ...context.getImageData(
          Math.floor(bitmap.width * fraction),
          Math.floor(bitmap.height / 2),
          1,
          1,
        ).data,
      ];
      const result = {
        width: bitmap.width,
        height: bitmap.height,
        left: sample(0.25),
        right: sample(0.75),
      };
      bitmap.close();
      return result;
    },
    [...archive[media(archive)[0]]],
  );
  expect(image.width / image.height).toBeCloseTo(1.5, 1);
  expect(image.width).toBeLessThanOrEqual(300);
  expect(image.height).toBeLessThanOrEqual(200);
  expect(image.left).toEqual([32, 96, 160, 255]);
  expect(image.right).toEqual([228, 170, 53, 255]);
});

test("default Word recognizes a real English scan as body paragraphs without a page image", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedTextPdf(browser);
  await writeFile(
    test.info().outputPath("source-scan.png"),
    fixture.screenshot,
  );
  await page.goto("/tools/pdf-to-word");
  expect(await extractedPageText(page, fixture.pdf)).toEqual([""]);
  const { archive, structure } = await convertDefault(
    page,
    fixture.pdf,
    "english-scan-body.pdf",
    "eng",
  );
  expect(structure.paragraphs.join(" ")).toContain("LOCAL OCR TEST");
  expect(structure.text).toContain("Invoice 48291");
  expect(structure.text.match(/48291/g)).toHaveLength(1);
  expect(media(archive)).toEqual([]);
  expect(structure.inlineImages).toBe(0);
  await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
});

test("default Word keeps covering paints in a scanned chart and skips a fully hidden chart", async ({
  page,
  browser,
}) => {
  const { pdf } = await scannedTextPdf(browser, false, true);
  const { archive, structure } = await convertDefault(
    page,
    pdf,
    "covered-charts.pdf",
    "eng",
  );
  expect(structure.text.match(/48291/g)).toHaveLength(1);
  expect(structure.inlineImages).toBe(1);
  expect(media(archive)).toHaveLength(1);
  const picture = await page.evaluate(
    async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const { width, height } = image;
      const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      image.close();
      return {
        width,
        height,
        covered: [...ctx.getImageData(300, 100, 1, 1).data],
      };
    },
    [...archive[media(archive)[0]]],
  );
  expect(picture).toEqual({ width: 400, height: 160, covered: [0, 0, 0, 255] });
});

test("default Word recovers visible body text from complex clips and hidden layers without secrets", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const clipped = pdf.addPage([600, 450]);
  clipped.pushOperators(
    pushGraphicsState(),
    rectangle(0, 0, 600, 450),
    rectangle(20, 40, 560, 130),
    clipEvenOdd(),
    endPath(),
  );
  clipped.drawText("VISIBLE REPORT", { x: 50, y: 330, font, size: 32 });
  clipped.drawText("Invoice 48291", { x: 50, y: 270, font, size: 32 });
  clipped.drawText("CLIPPED-PRIVATE-SECRET", { x: 40, y: 100, font, size: 28 });
  clipped.pushOperators(popGraphicsState());
  const group = pdf.context.register(
    pdf.context.obj({ Type: "OCG", Name: PDFString.of("Private layer") }),
  );
  pdf.catalog.set(
    PDFName.of("OCProperties"),
    pdf.context.obj({ OCGs: [group], D: { BaseState: "ON", OFF: [group] } }),
  );
  const layered = pdf.addPage([600, 450]);
  layered.drawText("VISIBLE LAYER", { x: 50, y: 330, font, size: 32 });
  layered.drawText("Invoice 17093", { x: 50, y: 270, font, size: 32 });
  layered.node
    .Resources()!
    .set(PDFName.of("Properties"), pdf.context.obj({ Private: group }));
  layered.pushOperators(
    PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
      PDFName.of("OC"),
      PDFName.of("Private"),
    ]),
  );
  layered.drawText("HIDDEN-PRIVATE-SECRET", { x: 40, y: 100, font, size: 28 });
  layered.pushOperators(endMarkedContent());
  const bytes = await pdf.save();
  await page.goto("/tools/pdf-to-word");
  const sourceText = await extractedPageText(page, bytes);
  expect(sourceText[0]).toContain("CLIPPED-PRIVATE-SECRET");
  expect(sourceText[1]).toContain("HIDDEN-PRIVATE-SECRET");
  const { archive, structure, xml } = await convertDefault(
    page,
    bytes,
    "visible-body.pdf",
    "eng",
  );
  expect(structure.text).toContain("VISIBLE REPORT");
  expect(structure.text).toContain("VISIBLE LAYER");
  expect(structure.text).toContain("48291");
  expect(structure.text).toContain("17093");
  expect(xml.includes("PRIVATE")).toBe(false);
  expect(xml.includes("SECRET")).toBe(false);
  expect(media(archive)).toEqual([]);
  await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
  await expect(page.locator(".ocr-confidence")).toContainText("第 2 页");
});

test("default Word keeps invisible white stroke-only text out of editable body", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const source = pdf.addPage([600, 450]);
  source.drawText("VISIBLE REPORT", { x: 50, y: 330, font, size: 32 });
  source.drawText("Invoice 48291", { x: 50, y: 270, font, size: 32 });
  source.pushOperators(
    pushGraphicsState(),
    setStrokingRgbColor(1, 1, 1),
    setTextRenderingMode(TextRenderingMode.Outline),
  );
  source.drawText("PRIVATE-STROKE-SECRET", {
    x: 40,
    y: 100,
    font,
    size: 28,
  });
  source.pushOperators(popGraphicsState());
  const bytes = await pdf.save();
  await page.goto("/tools/pdf-to-word");
  expect((await extractedPageText(page, bytes))[0]).toContain(
    "PRIVATE-STROKE-SECRET",
  );
  const { archive, structure, xml } = await convertDefault(
    page,
    bytes,
    "white-stroke-body.pdf",
    "eng",
  );
  expect(structure.text).toContain("VISIBLE REPORT");
  expect(structure.text).toContain("48291");
  expect(xml).not.toContain("PRIVATE");
  expect(xml).not.toContain("SECRET");
  expect(media(archive)).toEqual([]);
  await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
});

test("default Word recognizes visible body when a later black stroke hides a secret", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const source = pdf.addPage([600, 450]);
  source.drawText("VISIBLE REPORT", { x: 50, y: 330, font, size: 32 });
  source.drawText("Invoice 48291", { x: 50, y: 270, font, size: 32 });
  source.drawText("PRIVATE-STROKE-SECRET", {
    x: 50,
    y: 100,
    font,
    size: 32,
  });
  // The later opaque stroke fully covers the extracted secret glyphs.
  source.drawLine({
    start: { x: 42, y: 112 },
    end: { x: 500, y: 112 },
    thickness: 64,
    color: rgb(0, 0, 0),
  });
  const bytes = await pdf.save();
  await page.goto("/tools/pdf-to-word");
  expect((await extractedPageText(page, bytes))[0]).toContain(
    "PRIVATE-STROKE-SECRET",
  );
  const { archive, structure, xml } = await convertDefault(
    page,
    bytes,
    "black-stroke-body.pdf",
    "eng",
  );
  expect(structure.text).toContain("VISIBLE REPORT");
  expect(structure.text).toContain("48291");
  expect(xml).not.toContain("PRIVATE");
  expect(xml).not.toContain("SECRET");
  expect(media(archive)).toEqual([]);
  await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
});

test("default mixed document preserves native text once and recognizes only its scan", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedTextPdf(browser);
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf
    .addPage([600, 450])
    .drawText("NATIVE PAGE EXACT 1709", { x: 40, y: 350, font, size: 20 });
  const scan = await PDFDocument.load(fixture.pdf);
  pdf.addPage((await pdf.copyPages(scan, [0]))[0]);
  const { archive, structure } = await convertDefault(
    page,
    await pdf.save(),
    "mixed-editable-body.pdf",
    "eng",
  );
  expect(structure.text.match(/NATIVE PAGE EXACT 1709/g)).toHaveLength(1);
  expect(structure.text.match(/LOCAL OCR TEST/g)).toHaveLength(1);
  expect(structure.text.match(/Invoice 48291/g)).toHaveLength(1);
  expect(media(archive)).toEqual([]);
  const confidence = page.locator(".ocr-score-list li");
  await expect(confidence).toHaveCount(1);
  await expect(confidence).toContainText("第 2 页");
});

test("default Word recognizes a clean Chinese scan as editable body text", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const fixture = await scannedTextPdf(browser, true);
  await writeFile(
    test.info().outputPath("source-scan.png"),
    fixture.screenshot,
  );
  const { archive, structure } = await convertDefault(
    page,
    fixture.pdf,
    "chinese-scan-body.pdf",
    "chi_sim+eng",
  );
  const text = structure.text.replace(/\s+/g, "");
  expect(text).toContain("中文测试文件转换");
  expect(text).toContain("OCR48291");
  expect(text.match(/OCR48291/g)).toHaveLength(1);
  expect(media(archive)).toEqual([]);
  await expect(page.locator(".ocr-confidence")).toContainText("第 1 页");
});
