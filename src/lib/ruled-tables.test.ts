import { describe, expect, it } from "vitest";
import { getEditableBlocks } from "./document-layout";
import type { PdfRule } from "./pdf-rules";
import type { ConversionPage, PositionedText } from "./word-document";

const horizontal = (at: number, start = 40, end = 400): PdfRule => ({
  vertical: false,
  at,
  start,
  end,
});
const vertical = (at: number, start = 40, end = 160): PdfRule => ({
  vertical: true,
  at,
  start,
  end,
});
const item = (
  text: string,
  x: number,
  y: number,
  width = 34,
): PositionedText => ({ text, x, y, width, height: 12, fontSize: 12 });
const rules = [
  horizontal(40),
  horizontal(80),
  horizontal(120),
  horizontal(160),
  vertical(40),
  vertical(220),
  vertical(400),
];
const items = [
  item("姓名", 50, 50),
  item("部门", 230, 50),
  item("王明", 50, 90),
  item("销售", 230, 90),
  item("张燕", 50, 130),
];
function layout(
  edges: PdfRule[],
  fragments = items,
  extra: Partial<ConversionPage> = {},
) {
  return getEditableBlocks({
    number: 1,
    width: 612,
    height: 792,
    items: fragments,
    rules: edges,
    ...extra,
  });
}

describe("ruled PDF tables", () => {
  it("keeps a text-only grid in body order with a blank cell and styled wrapped text", () => {
    const fragments = [
      item("Title", 40, 12),
      ...items,
      item("经理", 50, 107),
      { ...item("部", 264, 90, 12), bold: true },
      item("After", 40, 174),
    ];
    const original = structuredClone(fragments);
    const blocks = layout(rules, fragments);
    expect(blocks.map((block) => block.type)).toEqual([
      "paragraph",
      "table",
      "paragraph",
    ]);
    const table = blocks[1];
    if (table.type !== "table") throw new Error("Missing table");
    expect(
      table.rows.map((row) =>
        row.map((cell) =>
          cell.lines.map((line) => line.items.map((run) => run.text)),
        ),
      ),
    ).toEqual([
      [[["姓名"]], [["部门"]]],
      [[["王明"], ["经理"]], [["销售", "部"]]],
      [[["张燕"]], []],
    ]);
    expect(table.rows[1][1].lines[0].items[1].bold).toBe(true);
    expect(fragments).toEqual(original);
  });

  it("joins neighboring short segments, including duplicate lines with rounding noise", () => {
    const edges = [
      ...rules.slice(1),
      horizontal(40, 40.2, 219.7),
      horizontal(40.12, 220.35, 399.9),
      vertical(220.2),
    ];
    expect(layout(edges).map((b) => b.type)).toEqual(["table"]);
  });

  it("separates two independent grids in reading order and preserves the intervening paragraph", () => {
    const second = rules.map((edge) =>
      edge.vertical ? vertical(edge.at, 240, 360) : horizontal(edge.at + 200),
    );
    const blocks = layout(
      [...second, ...rules],
      [
        ...items.map((i) => ({ ...i, text: i.text + "乙", y: i.y + 200 })),
        item("Between", 40, 185),
        ...items,
      ],
    );
    expect(blocks.map((b) => b.type)).toEqual(["table", "paragraph", "table"]);
    expect(JSON.stringify(blocks[0])).not.toContain("乙");
    expect(JSON.stringify(blocks[2])).toContain("乙");
  });

  it.each([
    ["an open outer edge", rules.slice(1)],
    [
      "a broken separator",
      [
        ...rules.slice(0, 5),
        vertical(220, 40, 100),
        vertical(220, 110, 160),
        vertical(400),
      ],
    ],
    [
      "an L-shaped merge",
      [
        horizontal(40),
        horizontal(80, 220),
        horizontal(120),
        horizontal(160),
        vertical(40),
        vertical(220, 80),
        vertical(400),
      ],
    ],
    [
      "a grid outside the page",
      [
        ...rules.slice(0, 4).map((e) => horizontal(e.at, -10)),
        vertical(-10),
        vertical(220),
        vertical(400),
      ],
    ],
    [
      "excessive geometry",
      Array.from({ length: 2400 }, (_, i) => rules[i % rules.length]),
    ],
  ] as const)("falls back to prose for %s", (_, edges) => {
    const blocks = layout([...edges]);
    expect(blocks.every((b) => b.type === "paragraph")).toBe(true);
    for (const fragment of items)
      expect(JSON.stringify(blocks).split(fragment.text)).toHaveLength(2);
  });

  it("does not absorb an adjacent column, a crossing run or a picture into the grid", () => {
    for (const fragment of [
      item("Beside", 435, 94),
      item("Crossing", 200, 90, 60),
      item("Across rows", 240, 75),
      { ...item("Rotated", 60, 112), angle: 90 },
    ]) {
      const blocks = layout(rules, [...items, fragment]);
      expect(blocks.every((b) => b.type === "paragraph")).toBe(true);
      expect(JSON.stringify(blocks)).toContain(fragment.text);
    }
    expect(
      layout(rules, items, {
        pictures: [
          {
            x: 245,
            y: 130,
            width: 25,
            height: 14,
            bytes: new Uint8Array([1]),
            type: "png",
          },
        ],
      }).every((b) => b.type === "paragraph"),
    ).toBe(true);
  });
});
