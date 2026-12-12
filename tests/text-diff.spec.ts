import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("text comparison can copy and download a Unicode diff with blank lines", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) =>
          localStorage.setItem("text-diff-copied", value),
      },
    });
  });
  await page.goto("/tools/text-diff");
  await page.locator("textarea").nth(0).fill("旧内容\n\n保留");
  await page.locator("textarea").nth(1).fill("新内容\n\n保留");
  await page.getByRole("button", { name: "处理文本" }).click();

  const expected = "-旧内容\n+新内容\n \n 保留";
  await expect(page.locator(".text-diff-result")).toContainText("1 + / 1 −");
  await page.getByRole("button", { name: "复制差异" }).click();
  await expect(page.getByRole("status")).toHaveText("差异已复制到剪贴板。");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("text-diff-copied")))
    .toBe(expected);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载差异 TXT" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("文本比较.txt");
  const path = await download.path();
  if (!path) throw new Error("The diff download has no local path");
  expect(await readFile(path, "utf8")).toBe(expected);
  await expect(page.getByRole("status")).toHaveText("结果已下载。");
});
