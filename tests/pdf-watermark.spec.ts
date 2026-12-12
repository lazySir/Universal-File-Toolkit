import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";

async function sourcePdf(rotated = false) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < (rotated ? 4 : 1); index++) {
    const page = pdf.addPage([560, 700]);
    // A nonzero crop origin exercises the displayed coordinates after rotation.
    page.setCropBox(40, 60, 480, 580);
    page.setRotation(degrees(index * 90));
    page.drawText("SOURCE PAGE " + (index + 1) + " INVOICE 48291", {
      x: 70,
      y: 610,
      size: 13,
      font,
    });
    page.drawRectangle({
      x: 70,
      y: 570,
      width: 100,
      height: 15,
      color: rgb(0.15, 0.35, 0.65),
    });
  }
  return Buffer.from(await pdf.save());
}

async function openWatermark(page: Page, source: Uint8Array) {
  await page.goto("/tools/pdf-watermark");
  await page.locator('input[type="file"]').setInputFiles({
    name: "source.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(source),
  });
  await expect(page.locator(".file-name").first()).toHaveText("source.pdf");
  await page.locator("#pdf-watermark-text").fill("内部资料 CONFIDENTIAL");
  await page.locator("#pdf-watermark-size").fill("36");
  await page.locator("#pdf-watermark-angle").fill("0");
  await page.locator("#pdf-watermark-color").fill("#cc2020");
  await page.locator("#pdf-watermark-placement").selectOption("center");
  await setOpacity(page, 65);
}

async function setOpacity(page: Page, percent: number) {
  await page
    .locator("#pdf-watermark-opacity")
    .evaluate((input: HTMLInputElement, value) => {
      input.value = String(value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, percent);
}

async function downloadPdf(page: Page, name: string) {
  await page.locator(".action-row .primary-button").click();
  await expect(
    page.locator(".output-row").or(page.locator(".error-banner")),
  ).toHaveCount(1);
  const error = page.locator(".error-banner");
  if (await error.count()) throw new Error(await error.innerText());
  const pending = page.waitForEvent("download");
  await page.locator(".download-button").click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const path = await download.path();
  if (!path) throw new Error("The watermarked PDF has no download path");
  const output = await readFile(path);
  await writeFile(test.info().outputPath(name), output);
  return output;
}

/** Compare actual PDF.js renders rather than accepting a successful download. */
async function comparePdf(
  page: Page,
  original: Uint8Array,
  output: Uint8Array,
) {
  return page.evaluate(
    async ({ source, result }) => {
      const loader = "/src/lib/pdfjs-loader.ts";
      const { pdfjsApi, pdfDocumentOptions } = await import(loader);
      const api = await pdfjsApi();
      const tasks = [source, result].map((bytes) =>
        api.getDocument(pdfDocumentOptions(new Uint8Array(bytes).buffer)),
      );
      try {
        const [before, after] = await Promise.all(
          tasks.map((task) => task.promise),
        );
        if (before.numPages !== after.numPages)
          throw new Error("Watermarking changed the document page count");
        const pages = [];
        for (let number = 1; number <= before.numPages; number++) {
          const sourcePage = await before.getPage(number);
          const resultPage = await after.getPage(number);
          const render = async (pdfPage: typeof sourcePage) => {
            const viewport = pdfPage.getViewport({ scale: 1 });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext("2d")!;
            await pdfPage.render({
              canvas,
              canvasContext: context,
              viewport,
              background: "rgb(255,255,255)",
            }).promise;
            const data = context.getImageData(
              0,
              0,
              canvas.width,
              canvas.height,
            ).data;
            const result = { data, width: canvas.width, height: canvas.height };
            canvas.width = canvas.height = 0;
            return result;
          };
          const [a, b] = await Promise.all([
            render(sourcePage),
            render(resultPage),
          ]);
          if (a.width !== b.width || a.height !== b.height)
            throw new Error(
              "Watermarking changed the displayed page dimensions",
            );
          let changedPixels = 0;
          let addedInk = 0;
          let left = b.width,
            right = -1,
            top = b.height,
            bottom = -1;
          for (let offset = 0; offset < a.data.length; offset += 4) {
            const difference = Math.max(
              Math.abs(a.data[offset] - b.data[offset]),
              Math.abs(a.data[offset + 1] - b.data[offset + 1]),
              Math.abs(a.data[offset + 2] - b.data[offset + 2]),
            );
            if (difference <= 3) continue;
            changedPixels++;
            addedInk +=
              Math.max(0, a.data[offset] - b.data[offset]) +
              Math.max(0, a.data[offset + 1] - b.data[offset + 1]) +
              Math.max(0, a.data[offset + 2] - b.data[offset + 2]);
            const pixel = offset / 4;
            const x = pixel % b.width,
              y = Math.floor(pixel / b.width);
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
          const content = await resultPage.getTextContent();
          const operators = await resultPage.getOperatorList();
          pages.push({
            number,
            width: b.width,
            height: b.height,
            changedPixels,
            addedInk,
            bounds: changedPixels ? { left, right, top, bottom } : null,
            text: content.items
              .map((item: { str?: string }) => item.str ?? "")
              .join(""),
            nativeTextPaints: operators.fnArray.filter(
              (op: number) => op === api.OPS.showText,
            ).length,
            vectorPaths: operators.fnArray.filter(
              (op: number) => op === api.OPS.constructPath,
            ).length,
          });
          sourcePage.cleanup();
          resultPage.cleanup();
        }
        return pages;
      } finally {
        await Promise.all(tasks.map((task) => task.destroy()));
      }
    },
    { source: [...original], result: [...output] },
  );
}

async function compareWatermarkPreview(
  page: Page,
  output: Uint8Array,
  number: number,
) {
  return page.evaluate(
    async ({ bytes, number }) => {
      const loader = "/src/lib/pdfjs-loader.ts";
      const { pdfjsApi, pdfDocumentOptions } = await import(loader);
      const api = await pdfjsApi();
      const loading = api.getDocument(
        pdfDocumentOptions(new Uint8Array(bytes).buffer),
      );
      try {
        const pdf = await loading.promise;
        const pdfPage = await pdf.getPage(number);
        const preview = document.querySelector<HTMLCanvasElement>(
          '[data-testid="pdf-watermark-preview"]',
        )!;
        const base = pdfPage.getViewport({ scale: 1 });
        const viewport = pdfPage.getViewport({
          scale: preview.width / base.width,
        });
        const rendered = document.createElement("canvas");
        rendered.width = Math.ceil(viewport.width);
        rendered.height = Math.ceil(viewport.height);
        const context = rendered.getContext("2d")!;
        await pdfPage.render({
          canvas: rendered,
          canvasContext: context,
          viewport,
        }).promise;
        if (
          preview.width !== rendered.width ||
          preview.height !== rendered.height
        )
          return {
            sameSize: false,
            overlap: 0,
            boundsDifference: Infinity,
            redPixels: 0,
          };
        const previewPixels = preview
          .getContext("2d")!
          .getImageData(0, 0, preview.width, preview.height).data;
        const outputPixels = context.getImageData(
          0,
          0,
          rendered.width,
          rendered.height,
        ).data;
        let intersection = 0,
          union = 0,
          redPixels = 0;
        const a = [preview.width, preview.height, -1, -1];
        const b = [...a];
        const red = (pixels: Uint8ClampedArray, offset: number) =>
          pixels[offset] > pixels[offset + 1] + 25 &&
          pixels[offset] > pixels[offset + 2] + 25;
        for (let offset = 0; offset < previewPixels.length; offset += 4) {
          const inPreview = red(previewPixels, offset),
            inOutput = red(outputPixels, offset);
          if (inPreview || inOutput) union++;
          if (inPreview && inOutput) intersection++;
          if (inOutput) redPixels++;
          const x = (offset / 4) % preview.width,
            y = Math.floor(offset / 4 / preview.width);
          for (const [present, bounds] of [
            [inPreview, a],
            [inOutput, b],
          ] as const) {
            if (!present) continue;
            bounds[0] = Math.min(bounds[0], x);
            bounds[1] = Math.min(bounds[1], y);
            bounds[2] = Math.max(bounds[2], x);
            bounds[3] = Math.max(bounds[3], y);
          }
        }
        return {
          sameSize: true,
          overlap: union ? intersection / union : 0,
          boundsDifference: Math.max(
            ...a.map((edge, index) => Math.abs(edge - b[index])),
          ),
          redPixels,
        };
      } finally {
        await loading.destroy();
      }
    },
    { bytes: [...output], number },
  );
}

test("Chinese watermark respects selected rotated CropBox pages and keeps native content", async ({
  page,
}) => {
  const source = await sourcePdf(true);
  await openWatermark(page, source);
  await expect(page.locator(".page-controls [role=status]")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  await expect(page.getByTestId("pdf-watermark-preview")).toHaveAttribute(
    "aria-label",
    /水印预览|Watermark preview/i,
  );
  await expect(page.locator(".page-controls [role=status]")).toContainText("4");
  await page.locator("#pdf-watermark-text").fill("内部资料");
  await page.locator("#pdf-ranges").fill("9");
  await expect(page.locator("#pdf-ranges")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.locator("#pdf-ranges")).toHaveAttribute(
    "aria-describedby",
    "pdf-ranges-error",
  );
  await page.locator("#pdf-ranges").fill("2-4");
  const output = await downloadPdf(page, "chinese-rotated-watermark.pdf");
  const renders = await comparePdf(page, source, output);
  expect(renders[0].changedPixels).toBe(0);
  for (const result of renders.slice(1)) {
    expect(result.text).toContain(
      "SOURCE PAGE " + result.number + " INVOICE 48291",
    );
    expect(result.nativeTextPaints).toBeGreaterThan(0);
    expect(result.vectorPaths).toBeGreaterThan(0);
    expect(result.changedPixels).toBeGreaterThan(150);
    expect(result.bounds).not.toBeNull();
    const bounds = result.bounds!;
    expect(
      Math.abs((bounds.left + bounds.right) / 2 - result.width / 2),
    ).toBeLessThan(25);
    expect(
      Math.abs((bounds.top + bounds.bottom) / 2 - result.height / 2),
    ).toBeLessThan(25);
  }
  const [before, after] = await Promise.all([
    PDFDocument.load(source),
    PDFDocument.load(output),
  ]);
  expect(after.getPageCount()).toBe(4);
  after.getPages().forEach((result, index) => {
    expect(result.getRotation()).toEqual(before.getPage(index).getRotation());
    expect(result.getCropBox()).toEqual(before.getPage(index).getCropBox());
    expect(result.getMediaBox()).toEqual(before.getPage(index).getMediaBox());
  });
  await writeFile(
    test.info().outputPath("render-comparison.json"),
    JSON.stringify(renders, null, 2),
  );
});

test("tiled watermarks cover more page area and opacity changes exported pixels", async ({
  page,
}) => {
  const source = await sourcePdf();
  await openWatermark(page, source);
  await page.locator("#pdf-watermark-text").fill("DRAFT");
  await setOpacity(page, 20);
  const faint = await downloadPdf(page, "faint-center.pdf");
  await setOpacity(page, 80);
  const strong = await downloadPdf(page, "strong-center.pdf");
  await page.locator("#pdf-watermark-placement").selectOption("tile");
  const tiled = await downloadPdf(page, "strong-tiled.pdf");
  const [a, b, c] = await Promise.all([
    comparePdf(page, source, faint),
    comparePdf(page, source, strong),
    comparePdf(page, source, tiled),
  ]);
  expect(a[0].changedPixels).toBeGreaterThan(100);
  expect(b[0].addedInk).toBeGreaterThan(a[0].addedInk * 2);
  expect(c[0].changedPixels).toBeGreaterThan(b[0].changedPixels * 2);
  expect(c[0].bounds!.bottom - c[0].bounds!.top).toBeGreaterThan(
    b[0].bounds!.bottom - b[0].bounds!.top + 100,
  );
  expect(c[0].text).toContain("SOURCE PAGE 1 INVOICE 48291");
});

test("angled Chinese preview matches downloaded watermarks on rotated pages", async ({
  page,
}) => {
  await openWatermark(page, await sourcePdf(true));
  await page.locator("#pdf-watermark-text").fill("内部资料 核验 48291");
  for (const angle of [35, -30]) {
    await page.locator("#pdf-watermark-angle").fill(String(angle));
    const output = await downloadPdf(page, "angled-" + angle + ".pdf");
    if (angle === -30) {
      for (let index = 0; index < 3; index++)
        await page
          .getByRole("button", { name: /^(上一页|Previous page)$/ })
          .click();
    }
    for (let number = 2; number <= 4; number++) {
      await page.getByRole("button", { name: /^(下一页|Next page)$/ }).click();
      await expect(page.getByTestId("pdf-watermark-preview")).toHaveAttribute(
        "aria-label",
        new RegExp(" " + number + "$"),
      );
      await expect
        .poll(
          async () =>
            (await compareWatermarkPreview(page, output, number)).overlap,
        )
        .toBeGreaterThan(0.8);
      const comparison = await compareWatermarkPreview(page, output, number);
      expect(comparison.sameSize).toBe(true);
      expect(comparison.redPixels).toBeGreaterThan(100);
      expect(comparison.boundsDifference).toBeLessThanOrEqual(2);
    }
    if (angle === 35)
      await page.screenshot({
        path: test.info().outputPath("desktop-watermark.png"),
        fullPage: true,
      });
  }
});

test("clearing or switching modes discards pending watermark work", async ({
  page,
}) => {
  const source = await sourcePdf();
  await openWatermark(page, source);
  // Hold the actual PNG callback so cancellation runs while work is pending.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    let hold = true;
    const pending: (() => void)[] = [];
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      original.call(
        this,
        (blob) => {
          if (hold) pending.push(() => callback(blob));
          else callback(blob);
        },
        type,
        quality,
      );
    };
    Object.assign(window, {
      watermarkPendingEncodes: () => pending.length,
      holdWatermarkEncodes: () => {
        hold = true;
      },
      releaseWatermarkEncodes: () => {
        hold = false;
        pending.splice(0).forEach((callback) => callback());
      },
    });
  });
  const pendingEncodes = () =>
    page.evaluate(() =>
      (
        window as unknown as { watermarkPendingEncodes: () => number }
      ).watermarkPendingEncodes(),
    );
  const release = () =>
    page.evaluate(async () => {
      (
        window as unknown as { releaseWatermarkEncodes: () => void }
      ).releaseWatermarkEncodes();
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
  await page.locator("#pdf-watermark-text").fill("FIRST PENDING");
  await page.locator("#pdf-watermark-text").fill("LATEST PENDING");
  await page.locator(".action-row .primary-button").click();
  await expect.poll(pendingEncodes).toBeGreaterThan(0);
  await page.locator(".control-panel .panel-heading .text-button").click();
  await release();
  await expect(page.locator(".file-name")).toHaveCount(0);
  await expect(page.getByTestId("pdf-watermark-preview")).toHaveCount(0);
  await expect(page.locator(".download-button")).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles({
    name: "source.pdf",
    mimeType: "application/pdf",
    buffer: source,
  });
  await page.locator("#pdf-watermark-text").fill("SWITCH PENDING");
  await page.evaluate(() =>
    (
      window as unknown as { holdWatermarkEncodes: () => void }
    ).holdWatermarkEncodes(),
  );
  await page.locator(".action-row .primary-button").click();
  await expect.poll(pendingEncodes).toBeGreaterThan(0);
  await page
    .locator(".mode-list")
    .getByRole("button", { name: /^(预览|Preview)$/ })
    .click();
  await release();
  await expect(page.getByTestId("pdf-watermark-preview")).toHaveCount(0);
  await expect(page.locator(".download-button")).toHaveCount(0);
  await expect(page.locator(".result-panel canvas")).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".result-panel canvas")
        .evaluate((canvas: HTMLCanvasElement) => {
          const pixels = canvas
            .getContext("2d")!
            .getImageData(0, 0, canvas.width, canvas.height).data;
          let red = 0;
          for (let offset = 0; offset < pixels.length; offset += 4)
            if (
              pixels[offset] > pixels[offset + 1] + 25 &&
              pixels[offset] > pixels[offset + 2] + 25
            )
              red++;
          return red;
        }),
    )
    .toBe(0);
  await expect(page.locator(".error-banner")).toHaveCount(0);
});

test("stale preview debounce callbacks cannot start an outdated render", async ({
  page,
}) => {
  await page.goto("/tools/pdf-watermark");
  await page.evaluate(() => {
    const callbacks = new Map<number, () => void>();
    const originalSetTimeout = window.setTimeout.bind(window);
    const originalClearTimeout = window.clearTimeout.bind(window);
    let nextTimerId = 1_000_000;
    window.setTimeout = ((handler, delay, ...args) => {
      if (delay === 120 && typeof handler === "function") {
        const id = nextTimerId++;
        callbacks.set(id, () => handler(...args));
        return id;
      }
      return originalSetTimeout(handler, delay, ...args);
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id) => {
      if (typeof id === "number" && callbacks.has(id)) return;
      originalClearTimeout(id);
    }) as typeof window.clearTimeout;
    Object.assign(window, {
      getWatermarkPreviewTimers: () => [...callbacks.keys()],
      fireWatermarkPreviewTimer: (id: number) => callbacks.get(id)?.(),
      watermarkPreviewDimensionChanges: 0,
    });
  });

  await page.locator('input[type="file"]').setInputFiles({
    name: "source.pdf",
    mimeType: "application/pdf",
    buffer: await sourcePdf(),
  });
  await expect(page.locator(".file-name").first()).toHaveText("source.pdf");
  await page.locator("#pdf-watermark-text").fill("FIRST DRAFT");
  await page.locator("#pdf-watermark-text").fill("LATEST DRAFT");
  await expect(page.getByTestId("pdf-watermark-preview")).toBeVisible();
  await page.getByTestId("pdf-watermark-preview").evaluate((canvas) => {
    new MutationObserver((records) => {
      const state = window as Window & {
        watermarkPreviewDimensionChanges: number;
      };
      state.watermarkPreviewDimensionChanges += records.length;
    }).observe(canvas, {
      attributes: true,
      attributeFilter: ["width", "height"],
    });
  });

  const timerIds = await page.evaluate(() =>
    (
      window as Window & { getWatermarkPreviewTimers: () => number[] }
    ).getWatermarkPreviewTimers(),
  );
  expect(timerIds.length).toBeGreaterThan(1);
  const fireTimer = (id: number) =>
    page.evaluate(
      (timerId) =>
        (
          window as Window & { fireWatermarkPreviewTimer: (id: number) => void }
        ).fireWatermarkPreviewTimer(timerId),
      id,
    );

  await fireTimer(timerIds[0]);
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(
      () =>
        (window as Window & { watermarkPreviewDimensionChanges: number })
          .watermarkPreviewDimensionChanges,
    ),
  ).toBe(0);

  await fireTimer(timerIds[timerIds.length - 1]);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { watermarkPreviewDimensionChanges: number })
            .watermarkPreviewDimensionChanges,
      ),
    )
    .toBeGreaterThan(0);
});

test("blank watermarks cannot run and changing any setting clears stale downloads", async ({
  page,
}) => {
  await openWatermark(page, await sourcePdf());
  const action = page.locator(".action-row .primary-button");
  await page.locator("#pdf-watermark-text").fill("   ");
  await expect(page.locator("#pdf-watermark-text")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.locator("#pdf-watermark-text")).toHaveAttribute(
    "aria-describedby",
    "pdf-watermark-text-error",
  );
  await expect(page.locator("#pdf-watermark-text-error")).toContainText(/120/);
  if (await action.isEnabled()) {
    await action.click();
    await expect(page.locator(".error-banner")).toBeVisible();
  } else await expect(action).toBeDisabled();
  await expect(page.locator(".download-button")).toHaveCount(0);
  await page.locator("#pdf-watermark-text").fill("APPROVED");
  const changes = [
    () => page.locator("#pdf-watermark-text").fill("REVIEWED"),
    () => page.locator("#pdf-watermark-size").fill("48"),
    () => page.locator("#pdf-watermark-color").fill("#2020cc"),
    () => setOpacity(page, 45),
    () => page.locator("#pdf-watermark-angle").fill("-30"),
    () => page.locator("#pdf-watermark-placement").selectOption("tile"),
    () => page.locator("#pdf-ranges").fill("1"),
  ];
  for (let index = 0; index < changes.length; index++) {
    await downloadPdf(page, "setting-" + index + ".pdf");
    await changes[index]();
    await expect(page.locator(".download-button")).toHaveCount(0);
  }
  for (const [id, valid] of [
    ["#pdf-watermark-size", "36"],
    ["#pdf-watermark-angle", "0"],
  ]) {
    await downloadPdf(page, "before-empty-" + id.slice(1) + ".pdf");
    await page.locator(id).fill("");
    await expect(action).toBeDisabled();
    await expect(page.locator(".validation-hint[role=alert]")).toBeVisible();
    const fieldId = id === "#pdf-watermark-size" ? "size" : "angle";
    await expect(page.locator(id)).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator(id)).toHaveAttribute(
      "aria-describedby",
      "pdf-watermark-" + fieldId + "-error",
    );
    await expect(page.locator(".download-button")).toHaveCount(0);
    await page.locator(id).fill(valid);
    await expect(action).toBeEnabled();
  }
});

test("watermark controls and live preview fit a phone screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openWatermark(page, await sourcePdf());
  const preview = page.getByTestId("pdf-watermark-preview");
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate(
        (canvas: HTMLCanvasElement) => canvas.width > 0 && canvas.height > 0,
      ),
    )
    .toBe(true);
  const previewSignature = () =>
    preview.evaluate((canvas: HTMLCanvasElement) => {
      const pixels = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let redPixels = 0;
      let signature = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (
          pixels[offset] > pixels[offset + 1] + 30 &&
          pixels[offset] > pixels[offset + 2] + 30
        )
          redPixels++;
        signature = (signature + pixels[offset] * (offset + 1)) % 1000000007;
      }
      return { redPixels, signature };
    });
  await expect
    .poll(async () => (await previewSignature()).redPixels)
    .toBeGreaterThan(50);
  const original = await previewSignature();
  await page.locator("#pdf-watermark-text").fill("手机预览 48291");
  await page.locator("#pdf-watermark-placement").selectOption("tile");
  await expect
    .poll(async () => (await previewSignature()).signature)
    .not.toBe(original.signature);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  const box = await preview.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(375);
  await downloadPdf(page, "mobile-watermark.pdf");
  await page.screenshot({
    path: test.info().outputPath("mobile-watermark.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
