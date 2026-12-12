import { expect, test, type Page } from "@playwright/test";
import {
  PDFDocument,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  PDFString,
  StandardFonts,
  clip,
  clipEvenOdd,
  drawObject,
  endMarkedContent,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
} from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";

async function visibilityPdf() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const addPage = (title: string) => {
    const page = pdf.addPage([300, 200]);
    page.drawText(title, { x: 30, y: 160, font, size: 16 });
    return page;
  };
  addPage("NORMAL-EDITABLE");
  for (const [title, secret, evenOdd, partial] of [
    ["Partial path clip", "PARTIAL-CLIP-SECRET", false, true],
    ["Full path clip", "FULL-CLIP-SECRET", false, false],
    ["Even odd hole", "EVEN-ODD-SECRET", true, false],
  ] as const) {
    const page = addPage(title);
    page.pushOperators(pushGraphicsState());
    if (evenOdd) {
      page.pushOperators(
        rectangle(0, 0, 300, 200),
        rectangle(25, 85, 250, 50),
        clipEvenOdd(),
        endPath(),
      );
    } else {
      page.pushOperators(
        rectangle(25, partial ? 85 : 20, partial ? 80 : 250, 45),
        clip(),
        endPath(),
      );
    }
    page.drawText(secret, { x: 30, y: 100, font, size: 18 });
    page.pushOperators(popGraphicsState());
  }
  const group = pdf.context.register(
    pdf.context.obj({
      Type: "OCG",
      Name: PDFString.of("Hidden test layer"),
    }),
  );
  pdf.catalog.set(
    PDFName.of("OCProperties"),
    pdf.context.obj({ OCGs: [group], D: { BaseState: "ON", OFF: [group] } }),
  );
  const hidden = addPage("VISIBLE-LAYER-TITLE");
  hidden.node
    .Resources()!
    .set(PDFName.of("Properties"), pdf.context.obj({ HiddenLayer: group }));
  hidden.pushOperators(
    PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
      PDFName.of("OC"),
      PDFName.of("HiddenLayer"),
    ]),
  );
  hidden.drawText("HIDDEN-OCG-SECRET", { x: 30, y: 100, font, size: 18 });
  hidden.pushOperators(endMarkedContent());
  const form = addPage("Form bounding box");
  const formStream = pdf.context.flateStream(
    "BT /Body 18 Tf 30 100 Td (FORM-CLIP-SECRET) Tj ET",
    {
      Type: "XObject",
      Subtype: "Form",
      BBox: [25, 85, 105, 130],
      Resources: { Font: { Body: font.ref } },
    },
  );
  const formName = form.node.newXObject(
    "ClippedForm",
    pdf.context.register(formStream),
  );
  form.pushOperators(drawObject(formName));
  const annotated = addPage("Annotation cover");
  annotated.drawText("ANNOTATION-COVERED-SECRET", {
    x: 30,
    y: 100,
    font,
    size: 16,
  });
  const appearance = pdf.context.register(
    pdf.context.flateStream("1 1 1 rg 0 0 1 1 re f", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 1, 1],
      Resources: {},
    }),
  );
  annotated.node.addAnnot(
    pdf.context.register(
      pdf.context.obj({
        Type: "Annot",
        Subtype: "Square",
        Rect: [25, 90, 290, 130],
        P: annotated.ref,
        F: 4,
        AP: { N: appearance },
      }),
    ),
  );
  const restored = addPage("Restored graphics state");
  restored.pushOperators(
    pushGraphicsState(),
    rectangle(0, 0, 10, 10),
    clip(),
    endPath(),
    popGraphicsState(),
  );
  restored.drawText("RESTORED-EDITABLE", { x: 30, y: 100, font, size: 18 });
  return Buffer.from(await pdf.save());
}

async function convert(
  page: Page,
  source: Buffer,
  mode: "editable" | "reflow",
) {
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption(mode);
  await page.locator('input[type="file"]').setInputFiles({
    name: "visibility.pdf",
    mimeType: "application/pdf",
    buffer: source,
  });
  await page.locator(".action-row .primary-button").click();
  await expect(page.locator(".output-row")).toHaveCount(1, { timeout: 20_000 });
  const pending = page.waitForEvent("download");
  await page.locator(".download-button").click();
  const download = await pending;
  const path = await download.path();
  if (!path) throw new Error("No Word download path");
  const output = await readFile(path);
  await writeFile(test.info().outputPath("visibility.pdf"), source);
  await writeFile(test.info().outputPath("visibility.docx"), output);
  const archive = unzipSync(output);
  const xml = strFromU8(archive["word/document.xml"]);
  await writeFile(test.info().outputPath("document.xml"), xml);
  return { archive, xml };
}

for (const mode of ["editable", "reflow"] as const) {
  test(`${mode} Word preserves clipping and hidden layer visibility`, async ({
    page,
  }) => {
    const source = await visibilityPdf();
    const { archive, xml } = await convert(page, source, mode);
    expect(xml).toContain("NORMAL-EDITABLE");
    expect(xml).toContain("RESTORED-EDITABLE");
    const sectionTextCounts = await page.evaluate((xml) => {
      const document = new DOMParser().parseFromString(xml, "application/xml");
      const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
      const body = document.getElementsByTagNameNS(ns, "body")[0];
      const counts: number[] = [];
      let count = 0;
      for (const child of body.children) {
        count += child.getElementsByTagNameNS(ns, "t").length;
        if (
          child.localName === "sectPr" ||
          child.getElementsByTagNameNS(ns, "sectPr").length
        ) {
          counts.push(count);
          count = 0;
        }
      }
      return counts;
    }, xml);
    expect(sectionTextCounts).toHaveLength(8);
    expect(sectionTextCounts.slice(1, 7)).toEqual([0, 0, 0, 0, 0, 0]);
    for (const secret of [
      "PARTIAL-CLIP-SECRET",
      "FULL-CLIP-SECRET",
      "EVEN-ODD-SECRET",
      "HIDDEN-OCG-SECRET",
      "FORM-CLIP-SECRET",
      "ANNOTATION-COVERED-SECRET",
    ])
      expect
        .soft(xml.includes(secret), `hidden text must not appear: ${secret}`)
        .toBe(false);
    const fallbackWarning = page
      .locator(".conversion-warning")
      .filter({ hasText: /保留为图片|kept as images/ });
    await expect(fallbackWarning).toHaveCount(1);
    await expect(fallbackWarning).toContainText(
      /(?:第 |Pages )2, 3, 4, 5, 6, 7(?: 页| contain)/,
    );
    const backgrounds = [2, 3, 4, 5, 6, 7].map((number) => {
      const image = archive[`word/media/page-${number}.png`];
      expect(
        image,
        `page ${number} must retain its rendered appearance`,
      ).toBeDefined();
      return [...image];
    });
    const comparisons = await page.evaluate(
      async ({ bytes, backgrounds }) => {
        const loaderPath = "/src/lib/pdfjs-loader.ts";
        const { pdfjsApi, pdfDocumentOptions } = await import(loaderPath);
        const api = await pdfjsApi();
        const loading = api.getDocument(
          pdfDocumentOptions(new Uint8Array(bytes).buffer),
        );
        const pdf = await loading.promise;
        const results: {
          extracted: string;
          changed: number;
          hiddenInk: number;
        }[] = [];
        try {
          for (let index = 0; index < backgrounds.length; index++) {
            const sourcePage = await pdf.getPage(index + 2);
            const viewport = sourcePage.getViewport({ scale: 1.5 });
            const sourceCanvas = document.createElement("canvas");
            sourceCanvas.width = Math.ceil(viewport.width);
            sourceCanvas.height = Math.ceil(viewport.height);
            const sourceContext = sourceCanvas.getContext("2d")!;
            await sourcePage.render({
              canvas: sourceCanvas,
              canvasContext: sourceContext,
              viewport,
              background: "rgb(255,255,255)",
            }).promise;
            const bitmap = await createImageBitmap(
              new Blob([new Uint8Array(backgrounds[index])], {
                type: "image/png",
              }),
            );
            const outputCanvas = document.createElement("canvas");
            outputCanvas.width = bitmap.width;
            outputCanvas.height = bitmap.height;
            const outputContext = outputCanvas.getContext("2d")!;
            outputContext.drawImage(bitmap, 0, 0);
            const before = sourceContext.getImageData(
              0,
              0,
              sourceCanvas.width,
              sourceCanvas.height,
            ).data;
            const after = outputContext.getImageData(
              0,
              0,
              outputCanvas.width,
              outputCanvas.height,
            ).data;
            let changed = 0;
            for (let offset = 0; offset < before.length; offset++)
              if (before[offset] !== after[offset]) changed++;
            const hidden = sourceContext.getImageData(
              120 * 1.5,
              75 * 1.5,
              150 * 1.5,
              35 * 1.5,
            ).data;
            let hiddenInk = 0;
            for (let offset = 0; offset < hidden.length; offset += 4)
              if (
                hidden[offset] < 250 ||
                hidden[offset + 1] < 250 ||
                hidden[offset + 2] < 250
              )
                hiddenInk++;
            const content = await sourcePage.getTextContent();
            results.push({
              extracted: content.items
                .map((item: { str?: string }) => item.str ?? "")
                .join(""),
              changed,
              hiddenInk,
            });
            bitmap.close();
            sourcePage.cleanup();
          }
        } finally {
          await loading.destroy();
        }
        return results;
      },
      { bytes: [...source], backgrounds },
    );
    expect(comparisons.map((result) => result.changed)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(comparisons.map((result) => result.hiddenInk)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(comparisons[0].extracted).toContain("PARTIAL-CLIP-SECRET");
    expect(comparisons[1].extracted).toContain("FULL-CLIP-SECRET");
    expect(comparisons[2].extracted).toContain("EVEN-ODD-SECRET");
    expect(comparisons[3].extracted).toContain("HIDDEN-OCG-SECRET");
    expect(comparisons[4].extracted).toContain("FORM-CLIP-SECRET");
    expect(comparisons[5].extracted).toContain("ANNOTATION-COVERED-SECRET");
  });
}
