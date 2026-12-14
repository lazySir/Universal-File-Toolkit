import { describe, expect, it } from "vitest";
import { getEditableBlocks, type FlowBlock } from "./document-layout";
import type { ConversionPage, PositionedText } from "./word-document";

const item = (
  text: string,
  x: number,
  y: number,
  extra: Partial<PositionedText> = {},
): PositionedText => ({
  text,
  x,
  y,
  width: 150,
  height: 12,
  fontSize: 12,
  ...extra,
});
const page = (items: PositionedText[]): ConversionPage => ({
  number: 1,
  width: 612,
  height: 792,
  items,
});
const texts = (blocks: FlowBlock[]) =>
  blocks.map((block) =>
    block.type === "paragraph"
      ? block.lines.map((line) => line.items.map((value) => value.text))
      : block.rows.map((row) =>
          row.map((cell) =>
            cell.lines.flatMap((line) => line.items.map((value) => value.text)),
          ),
        ),
  );

describe("editable document layout", () => {
  it("keeps bullet and numbered list items in separate paragraphs", () => {
    const result = getEditableBlocks(
      page([
        item("• One", 40, 30),
        item("• Two", 40, 48),
        item("1. First", 40, 90),
        item("2. Second", 40, 108),
        item("Normal text with 3.14 inside", 40, 150),
        item("continues in the same paragraph", 40, 168),
      ]),
    );
    expect(texts(result)).toEqual([
      [["• One"]],
      [["• Two"]],
      [["1. First"]],
      [["2. Second"]],
      [["Normal text with 3.14 inside"], ["continues in the same paragraph"]],
    ]);
  });
  it("groups continuous English and Chinese lines into editable paragraphs", () => {
    expect(
      texts(
        getEditableBlocks(
          page([
            item("English first line", 40, 50),
            item("continues on this line.", 40, 68),
            item("中文段落第一行", 40, 110),
            item("第二行继续正文。", 40, 128),
          ]),
        ),
      ),
    ).toEqual([
      [["English first line"], ["continues on this line."]],
      [["中文段落第一行"], ["第二行继续正文。"]],
    ]);
  });

  it("separates titles, larger gaps and indentation changes", () => {
    const result = getEditableBlocks(
      page([
        item("Title", 40, 20, { fontSize: 24, height: 24, bold: true }),
        item("Body first", 40, 58),
        item("Body next", 40, 76),
        item("Indented section", 64, 94),
        item("After a gap", 40, 140),
      ]),
    );
    expect(texts(result)).toEqual([
      [["Title"]],
      [["Body first"], ["Body next"]],
      [["Indented section"]],
      [["After a gap"]],
    ]);
  });

  it("keeps independent columns in separate paragraphs and in reading order", () => {
    expect(
      texts(
        getEditableBlocks(
          page([
            item("right first", 330, 60),
            item("left first", 40, 50),
            item("right next", 330, 78),
            item("left next", 40, 68),
          ]),
        ),
      ),
    ).toEqual([
      [["left first"], ["left next"]],
      [["right first"], ["right next"]],
    ]);
  });

  it("recognizes three stable rows with right-aligned numeric cells", () => {
    const result = getEditableBlocks(
      page([
        item("Product", 40, 50, { width: 90 }),
        item("Price", 330, 50, { width: 35 }),
        item("Apples", 40, 70, { width: 45 }),
        item("1.25", 341, 70, { width: 24 }),
        item("Oranges", 40, 90, { width: 55 }),
        item("100.00", 329, 90, { width: 36 }),
      ]),
    );
    expect(result).toHaveLength(1);
    expect(result[0].type).toBe("table");
    expect(texts(result)).toEqual([
      [
        [["Product"], ["Price"]],
        [["Apples"], ["1.25"]],
        [["Oranges"], ["100.00"]],
      ],
    ]);
  });

  it("keeps styled fragments together inside Chinese table cells", () => {
    const result = getEditableBlocks(
      page([
        item("商品", 40, 50, { width: 24 }),
        item("名称", 64, 50, { width: 24, bold: true }),
        item("数量", 230, 50, { width: 24 }),
        item("金额", 420, 50, { width: 24 }),
        item("苹果", 40, 70, { width: 24 }),
        item("2", 230, 70, { width: 6 }),
        item("￥", 420, 70, { width: 12 }),
        item("12.00", 432, 70, { width: 30 }),
        item("橙子", 40, 90, { width: 24 }),
        item("3", 230, 90, { width: 6 }),
        item("18.00", 420, 90, { width: 30 }),
      ]),
    );
    expect(result[0].type).toBe("table");
    expect(texts(result)).toEqual([
      [
        [["商品", "名称"], ["数量"], ["金额"]],
        [["苹果"], ["2"], ["￥", "12.00"]],
        [["橙子"], ["3"], ["18.00"]],
      ],
    ]);
  });

  it("does not infer tables from aligned prose or only two numeric rows", () => {
    const prose = getEditableBlocks(
      page([
        item("First left", 40, 50, { width: 40 }),
        item("First right", 330, 50, { width: 40 }),
        item("Next left", 40, 70, { width: 40 }),
        item("Next right", 330, 70, { width: 40 }),
        item("Last left", 40, 90, { width: 40 }),
        item("Last right", 330, 90, { width: 40 }),
      ]),
    );
    const short = getEditableBlocks(
      page([
        item("Product", 40, 50, { width: 40 }),
        item("Price", 330, 50, { width: 35 }),
        item("Apples", 40, 70, { width: 45 }),
        item("3.00", 330, 70, { width: 24 }),
      ]),
    );
    expect(prose.every((block) => block.type === "paragraph")).toBe(true);
    expect(short.every((block) => block.type === "paragraph")).toBe(true);
  });

  it("does not bridge widely separated numeric rows into a table", () => {
    const result = getEditableBlocks(
      page([
        item("A", 40, 50, { width: 10 }),
        item("1", 330, 50, { width: 6 }),
        item("B", 40, 120, { width: 10 }),
        item("2", 330, 120, { width: 6 }),
        item("C", 40, 190, { width: 10 }),
        item("3", 330, 190, { width: 6 }),
      ]),
    );
    expect(result.every((block) => block.type === "paragraph")).toBe(true);
  });

  it("retains every valid fragment, its geometry and the input array", () => {
    const source = [
      item("small", 40, 90.4, { width: 30, baseline: 100 }),
      item("LARGE", 74, 80.8, {
        width: 70,
        fontSize: 24,
        height: 24,
        baseline: 100,
      }),
      item("next", 40, 120),
      item("rotated", 580, 50, { width: 12, height: 72, angle: 90 }),
    ];
    const original = structuredClone(source);
    const blocks = getEditableBlocks(page(source));
    const found = blocks.flatMap((block) =>
      block.type === "paragraph"
        ? block.lines.flatMap((line) => line.items)
        : block.rows.flatMap((row) =>
            row.flatMap((cell) => cell.lines.flatMap((line) => line.items)),
          ),
    );
    expect(found).toHaveLength(source.length);
    expect(new Set(found.map((value) => value.text)).size).toBe(source.length);
    for (const value of source) expect(found).toContainEqual(value);
    expect(source).toEqual(original);
    expect(getEditableBlocks(page([]))).toEqual([]);
  });
});
