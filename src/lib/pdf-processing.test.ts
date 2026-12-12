import { describe, expect, it } from "vitest";
import { parsePageGroups, processPdf } from "./pdf-processing";

describe("PDF page range parsing", () => {
  it("expands individual pages and ranges to zero-based indexes", () => {
    expect(parsePageGroups("1-3, 5", 5)).toEqual([[0, 1, 2], [4]]);
  });

  it("rejects empty, malformed, reversed, and out-of-range input", () => {
    expect(() => parsePageGroups("", 5)).toThrow(/Enter one or more/);
    expect(() => parsePageGroups("1-x", 5)).toThrow(/Invalid page range/);
    expect(() => parsePageGroups("4-2", 5)).toThrow(/between 1 and 5/);
    expect(() => parsePageGroups("1, 6", 5)).toThrow(/between 1 and 5/);
    expect(() => parsePageGroups("1-1000, 1-1000", 1000)).toThrow(
      /no more than 1000 pages/,
    );
  });
});

describe("PDF processing", () => {
  async function makePdf(pageCount: number, name: string) {
    const { PDFDocument } = await import("pdf-lib");
    const document = await PDFDocument.create();
    for (let page = 0; page < pageCount; page += 1)
      document.addPage([200 + page, 300]);
    const blob = new Blob([await document.save()], { type: "application/pdf" });
    return Object.assign(blob, { name }) as File;
  }

  it("splits, extracts selected pages, and deletes pages", async () => {
    const file = await makePdf(3, "sample.pdf");
    const progress = () => undefined;
    const split = await processPdf("split", [file], {}, progress);
    const extracted = await processPdf(
      "extract",
      [file],
      { ranges: "1, 3" },
      progress,
    );
    const deleted = await processPdf(
      "delete",
      [file],
      { ranges: "2" },
      progress,
    );
    const { PDFDocument } = await import("pdf-lib");
    expect(split).toHaveLength(3);
    expect((await PDFDocument.load(extracted[0].buffer)).getPageCount()).toBe(
      1,
    );
    expect((await PDFDocument.load(extracted[1].buffer)).getPageCount()).toBe(
      1,
    );
    expect((await PDFDocument.load(deleted[0].buffer)).getPageCount()).toBe(2);
  });

  it("merges and reorders pages while preventing an empty PDF", async () => {
    const first = await makePdf(1, "first.pdf");
    const second = await makePdf(2, "second.pdf");
    const progress = () => undefined;
    const merged = await processPdf("merge", [first, second], {}, progress);
    const reordered = await processPdf(
      "reorder",
      [second],
      { order: "2, 1" },
      progress,
    );
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(merged[0].buffer)).getPageCount()).toBe(3);
    expect((await PDFDocument.load(reordered[0].buffer)).getPageCount()).toBe(
      2,
    );
    await expect(
      processPdf("delete", [first], { ranges: "1" }, progress),
    ).rejects.toThrow(/keep at least one page/);
  });
});
