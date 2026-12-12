import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { strFromU8, unzipSync } from "fflate";
import { readFile, writeFile } from "node:fs/promises";

test("editable Word keeps covered text behind later shapes and images", async ({
  page,
}) => {
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("editable");
  const bluePng = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2060a0";
    context.fillRect(0, 0, 2, 2);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const normal = pdf.addPage([300, 200]);
  normal.drawRectangle({
    x: 25,
    y: 90,
    width: 240,
    height: 40,
    color: rgb(0.8, 0.9, 1),
  });
  normal.drawText("Still editable", { x: 30, y: 100, font, size: 18 });
  // This later graphic is disjoint from the title; it must not remove editability.
  normal.drawRectangle({
    x: 25,
    y: 20,
    width: 240,
    height: 40,
    color: rgb(0.2, 0.4, 0.8),
  });
  const shape = pdf.addPage([300, 200]);
  shape.drawText("SHAPE-COVERED", { x: 30, y: 100, font, size: 18 });
  shape.drawRectangle({
    x: 25,
    y: 90,
    width: 240,
    height: 40,
    color: rgb(1, 1, 1),
  });
  const image = pdf.addPage([300, 200]);
  image.drawText("IMAGE-COVERED", { x: 30, y: 100, font, size: 18 });
  image.drawImage(await pdf.embedPng(Buffer.from(bluePng, "base64")), {
    x: 25,
    y: 90,
    width: 240,
    height: 40,
  });
  const source = Buffer.from(await pdf.save());
  await page.locator("input[type=file]").setInputFiles({
    name: "occlusion.pdf",
    mimeType: "application/pdf",
    buffer: source,
  });
  await page.locator(".action-row .primary-button").click();
  await expect(page.locator(".output-row")).toHaveCount(1);
  const pending = page.waitForEvent("download");
  await page.locator(".download-button").click();
  const download = await pending;
  const path = await download.path();
  if (!path) throw new Error("The Word download has no local path");
  const output = await readFile(path);
  await writeFile(test.info().outputPath("occlusion.pdf"), source);
  await writeFile(test.info().outputPath("occlusion.docx"), output);
  const zip = unzipSync(output);
  const xml = strFromU8(zip["word/document.xml"]);
  expect(xml).toContain("Still editable");
  expect(xml).not.toContain("SHAPE-COVERED");
  expect(xml).not.toContain("IMAGE-COVERED");
  expect(xml.match(/<w:txbxContent>/g)).toHaveLength(1);
  await expect(page.locator(".conversion-warning")).toHaveCount(1);
  await expect(page.locator(".conversion-warning")).toContainText("第 2, 3 页");
  const regions = await page.evaluate(
    async (images) => {
      const result: number[][] = [];
      for (const bytes of images) {
        const bitmap = await createImageBitmap(
          new Blob([new Uint8Array(bytes)], { type: "image/png" }),
        );
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        // Every pixel inside the covering shape/image must retain its solid fill.
        const { data } = context.getImageData(
          40 * 1.5,
          75 * 1.5,
          200 * 1.5,
          20 * 1.5,
        );
        const colors = new Set<string>();
        for (let index = 0; index < data.length; index += 4)
          colors.add([data[index], data[index + 1], data[index + 2]].join(","));
        result.push(
          [...colors].flatMap((color) => color.split(",").map(Number)),
        );
        bitmap.close();
      }
      return result;
    },
    [[...zip["word/media/page-2.png"]], [...zip["word/media/page-3.png"]]],
  );
  expect(regions).toEqual([
    [255, 255, 255],
    [32, 96, 160],
  ]);
});
