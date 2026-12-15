import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";

test("CSV to Excel downloads the first conversion without reloading or changing text values", async ({
  page,
}) => {
  await page.goto("/tools/csv-excel");
  const rows = [
    ["编号", "项目", "金额"],
    ["001", "文档转换", "480.00"],
    ["002", "图片处理", "160.00"],
  ];
  await page.locator('input[type="file"]').setInputFiles({
    name: "项目清单.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(rows.map((row) => row.join(",")).join("\r\n")),
  });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.getByRole("button", { name: "处理并下载" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("项目清单.xlsx");
  await expect(page.getByRole("status")).toContainText("已下载 1 个文件");
  const file = await download.path();
  if (!file) throw new Error("Missing workbook download");
  const workbook = XLSX.read(await readFile(file));
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  expect(XLSX.utils.sheet_to_json(sheet, { header: 1 })).toEqual(rows);
});
