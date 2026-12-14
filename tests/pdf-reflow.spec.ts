import { test, expect, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";

async function convert(page: Page, pdf: Uint8Array, name: string) {
  await page.goto("/tools/pdf-to-word");
  await page.locator("#pdf-word-mode").selectOption("reflow");
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf),
  });
  await expect(page.locator(".file-name").first()).toHaveText(name);
  await page.locator(".action-row .primary-button").click();
  await expect(page.locator(".output-row")).toHaveCount(1);
  const downloaded = page.waitForEvent("download");
  await page.locator(".download-button").click();
  const download = await downloaded;
  const path = await download.path();
  if (!path) throw new Error("No DOCX download path");
  const bytes = await readFile(path);
  await writeFile(test.info().outputPath(download.suggestedFilename()), bytes);
  const archive = unzipSync(bytes);
  const xml = strFromU8(archive["word/document.xml"]);
  await writeFile(test.info().outputPath("document.xml"), xml);
  return { archive, xml };
}

test("flowing Word contains continuous paragraphs and a native numeric table", async ({
  page,
}) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const source = pdf.addPage([612, 792]);
  source.drawText("Editable report", { x: 40, y: 740, size: 20, font: bold });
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
  const labels = ["Product", "Apples", "Oranges"];
  const values = ["Count", "3", "12"];
  for (let row = 0; row < 3; row++) {
    source.drawText(labels[row], { x: 40, y: 610 - row * 20, size: 12, font });
    source.drawText(values[row], { x: 300, y: 610 - row * 20, size: 12, font });
  }
  const { archive, xml } = await convert(
    page,
    await pdf.save(),
    "reflow-report.pdf",
  );
  expect(xml).not.toContain("<w:txbxContent>");
  expect(xml.match(/<w:tbl>/g)).toHaveLength(1);
  expect(xml.match(/<w:tr>/g)).toHaveLength(3);
  expect(xml.match(/<w:tc>/g)).toHaveLength(6);
  expect(
    Object.keys(archive).some((name) => name.startsWith("word/media/")),
  ).toBe(false);
  const validation = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    return {
      malformed: doc.getElementsByTagName("parsererror").length > 0,
      paragraphs: [...doc.getElementsByTagNameNS(ns, "p")].map((paragraph) =>
        [...paragraph.getElementsByTagNameNS(ns, "t")]
          .map((t) => t.textContent)
          .join(""),
      ),
      cellEndTags: [...doc.getElementsByTagNameNS(ns, "tc")].map(
        (cell) => cell.lastElementChild?.localName,
      ),
      widths: [...doc.getElementsByTagNameNS(ns, "gridCol")].map((col) =>
        Number(col.getAttributeNS(ns, "w")),
      ),
    };
  }, xml);
  expect(validation.malformed).toBe(false);
  expect(validation.paragraphs).toContain(
    "First sentence continues on the next source line.",
  );
  expect(validation.paragraphs).toEqual(
    expect.arrayContaining([
      "Product",
      "Count",
      "Apples",
      "3",
      "Oranges",
      "12",
    ]),
  );
  expect(validation.cellEndTags.every((name) => name === "p")).toBe(true);
  expect(validation.widths).toHaveLength(2);
  expect(validation.widths.every((width) => width > 0)).toBe(true);
  await expect(page.locator(".conversion-warning").first()).toContainText(
    /重排|flowing/,
  );
});

test("flowing Word rebuilds a Chinese table printed with a page clip", async ({
  page,
  browser,
}) => {
  const source = await browser.newPage();
  let pdf: Buffer;
  try {
    await source.setContent(`<!doctype html><html lang="zh-CN"><style>
      body{font:16px SimSun,serif}table{border-collapse:collapse;width:640px;margin:40px 0}
      td,th{border:1px solid #222;padding:10px;text-align:left}</style>
      <p>活动名单</p><table><tr><th colspan="2">姓名和分工</th><th>地点</th></tr>
      <tr><td>李明</td><td>接待</td><td>前厅</td></tr>
      <tr><td>张娜</td><td>讲解</td><td></td></tr></table><p>名单结束</p></html>`);
    pdf = await source.pdf({ format: "A4" });
  } finally {
    await source.close();
  }
  await writeFile(test.info().outputPath("source.pdf"), pdf);
  const { xml } = await convert(page, pdf, "printed-table.pdf");
  expect(xml.match(/<w:tbl>/g)).toHaveLength(1);
  expect(xml.match(/<w:tr>/g)).toHaveLength(3);
  expect(xml.match(/<w:tc>/g)).toHaveLength(8);
  expect(xml).toContain('<w:gridSpan w:val="2"/>');
  expect(xml).toContain("<w:tblBorders>");
  const body = xml.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
  expect(body).toBe("活动名单姓名和分工地点李明接待前厅张娜讲解名单结束");
});

test("flowing Word separates two adjacent grids without intervening text", async ({
  page,
}) => {
  const pdf = await PDFDocument.create();
  const source = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [index, name] of ["Morning", "Evening"].entries()) {
    const top = 720 - index * 180;
    for (const [row, values] of [
      [name, "Team"],
      ["Editor", "Review"],
    ].entries()) {
      for (const [col, text] of values.entries()) {
        const x = 50 + col * 235,
          y = top - (row + 1) * 42;
        source.drawRectangle({
          x,
          y,
          width: 235,
          height: 42,
          borderWidth: 1,
          borderColor: rgb(0, 0, 0),
          color: row === 0 ? rgb(0.9, 0.95, 1) : undefined,
        });
        source.drawText(text, { font, size: 12, x: x + 10, y: y + 16 });
      }
    }
  }
  const bytes = await pdf.save();
  await writeFile(test.info().outputPath("source.pdf"), bytes);
  const { xml } = await convert(page, bytes, "adjacent-tables.pdf");
  expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
  expect(xml.indexOf("Morning")).toBeLessThan(xml.indexOf("Evening"));
  expect(xml).toMatch(/<\/w:tbl><w:p>.*?<\/w:p><w:tbl>/);
});

test("flowing Word retains Chinese content and an image-only source page", async ({
  page,
  browser,
}) => {
  const source = await browser.newPage();
  let chinese: Buffer;
  try {
    await source.setContent(
      '<html lang="zh-CN"><style>body{font-family:SimSun,serif;font-size:12pt;line-height:16pt}h1{font-size:20pt}</style><h1>中文编辑测试</h1><p>第一行中文内容<br>第二行连续编辑</p></html>',
    );
    chinese = await source.pdf({ format: "A4" });
  } finally {
    await source.close();
  }
  const pdf = await PDFDocument.load(chinese);
  const image = await pdf.embedPng(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1sAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  const scan = pdf.addPage([612, 792]);
  scan.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  const { archive, xml } = await convert(
    page,
    await pdf.save(),
    "chinese-and-scan.pdf",
  );
  expect(xml).toContain("中文编辑测试");
  expect(xml).toContain("第一行中文内容");
  expect(xml).toContain("第二行连续编辑");
  expect(xml).not.toContain("<w:txbxContent>");
  expect(xml).toContain('r:embed="image2"');
  expect(archive["word/media/page-1.png"]).toBeUndefined();
  expect(archive["word/media/page-2.png"]).toBeDefined();
  expect(xml.match(/<w:sectPr>/g)).toHaveLength(2);
});
