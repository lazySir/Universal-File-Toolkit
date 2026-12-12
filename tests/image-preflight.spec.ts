import { expect, test } from "@playwright/test";

test("oversized PNG dimensions are rejected before image decoding", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "createImageBitmap", {
      configurable: true,
      value: () => {
        localStorage.setItem("image-decode-called", "yes");
        return Promise.reject(new Error("Decoder should not run"));
      },
    });
  });
  await page.goto("/tools/image-convert");
  await page.locator("#image-file-input").evaluate((element) => {
    const input = element as HTMLInputElement;
    input.addEventListener(
      "change",
      () => {
        localStorage.setItem(
          "image-uploaded",
          input.files?.[0]?.name ?? "none",
        );
      },
      true,
    );
  });
  await page.locator("#image-file-input").setInputFiles({
    name: "oversized.png",
    mimeType: "image/png",
    buffer: Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 39,
      17, 0, 0, 15, 160,
    ]),
  });

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("image-uploaded")))
    .toBe("oversized.png");
  await expect(page.getByRole("alert")).toContainText(/40 megapixel/i);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("image-decode-called")),
    )
    .toBeNull();
});
