import { describe, expect, it } from "vitest";
import { pagesToText } from "./word-document";
import type { PositionedText } from "./word-document";
import { getTextLines } from "./text-layout";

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
const reading = (items: PositionedText[]): string =>
  pagesToText([{ number: 1, width: 612, height: 792, items }]);

describe("PDF geometric reading order", () => {
  it("reads narrow newspaper gutters independently of shared baselines", () => {
    expect(
      reading([
        item("left first sentence", 36, 50),
        item("middle first sentence", 224, 60),
        item("right first sentence", 412, 70),
        item("left next sentence", 36, 90),
        item("middle next sentence", 224, 100),
        item("right next sentence", 412, 110),
      ]),
    ).toBe(
      "left first sentence\nleft next sentence\nmiddle first sentence\nmiddle next sentence\nright first sentence\nright next sentence",
    );
  });

  it("reads staggered two-column baselines down each column", () => {
    expect(
      reading([
        item("right 2", 330, 100),
        item("left 2", 40, 90),
        item("right 1", 330, 60),
        item("left 1", 40, 50),
      ]),
    ).toBe("left 1\nleft 2\nright 1\nright 2");
  });

  it("reads three staggered columns between full-width content", () => {
    expect(
      reading([
        item("Title", 40, 20, { width: 530 }),
        item("left 1", 40, 50, { width: 110 }),
        item("middle 1", 230, 60, { width: 110 }),
        item("right 1", 420, 70, { width: 110 }),
        item("left 2", 40, 90, { width: 110 }),
        item("middle 2", 230, 100, { width: 110 }),
        item("right 2", 420, 110, { width: 110 }),
        item("Footer", 40, 150, { width: 530 }),
      ]),
    ).toBe(
      "Title\nleft 1\nleft 2\nmiddle 1\nmiddle 2\nright 1\nright 2\nFooter",
    );
  });

  it("keeps a shorter cross-column footer after both body columns", () => {
    expect(
      reading([
        item("Heading", 40, 20, { width: 449 }),
        item("left first", 40, 90, { width: 171 }),
        item("right first", 330, 102, { width: 180 }),
        item("left next", 40, 112, { width: 161 }),
        item("right next", 330, 124, { width: 170 }),
        item("Footer across the gutter", 40, 710, { width: 288 }),
      ]),
    ).toBe(
      "Heading\nleft first\nleft next\nright first\nright next\nFooter across the gutter",
    );
  });

  it("retains row order for repeated aligned table cells", () => {
    expect(
      reading([
        item("A1", 40, 50, { width: 30 }),
        item("B1", 230, 50, { width: 30 }),
        item("C1", 420, 50, { width: 30 }),
        item("A2", 40, 80, { width: 30 }),
        item("B2", 230, 80, { width: 30 }),
        item("C2", 420, 80, { width: 30 }),
        item("A3", 40, 110, { width: 30 }),
        item("B3", 230, 110, { width: 30 }),
        item("C3", 420, 110, { width: 30 }),
      ]),
    ).toBe("A1 B1 C1\nA2 B2 C2\nA3 B3 C3");
  });

  it("retains compact two-cell tables without treating them as prose columns", () => {
    expect(
      reading([
        item("Name", 40, 50, { width: 40 }),
        item("Count", 330, 50, { width: 35 }),
        item("Apples", 40, 70, { width: 45 }),
        item("3", 330, 70, { width: 6 }),
      ]),
    ).toBe("Name Count\nApples 3");
  });

  it("retains row order for right-aligned compact numeric cells", () => {
    expect(
      reading([
        item("Product", 40, 50, { width: 60 }),
        item("Price", 330, 50, { width: 35 }),
        item("Apple juice", 40, 70, { width: 68 }),
        item("2.00", 341, 70, { width: 24 }),
        item("Orange juice", 40, 90, { width: 74 }),
        item("10.00", 335, 90, { width: 30 }),
      ]),
    ).toBe("Product Price\nApple juice 2.00\nOrange juice 10.00");
  });

  it("resets the column geometry after a full-width section heading", () => {
    expect(
      reading([
        item("upper left first", 40, 30),
        item("upper right first", 330, 40),
        item("upper left next", 40, 70),
        item("upper right next", 330, 80),
        item("New section", 40, 120, { width: 530 }),
        item("lower left first", 36, 150),
        item("lower middle first", 224, 160),
        item("lower right first", 412, 170),
        item("lower left next", 36, 190),
        item("lower middle next", 224, 200),
        item("lower right next", 412, 210),
      ]),
    ).toBe(
      "upper left first\nupper left next\nupper right first\nupper right next\nNew section\nlower left first\nlower left next\nlower middle first\nlower middle next\nlower right first\nlower right next",
    );
  });

  it("keeps font fragments together inside each column line", () => {
    expect(
      getTextLines({
        width: 612,
        items: [
          item("left normal", 40, 50, { width: 65 }),
          item("left bold", 110, 50, { width: 65, bold: true }),
          item("right normal", 330, 60, { width: 65 }),
          item("right bold", 400, 60, { width: 65, bold: true }),
          item("left next", 40, 80),
          item("right next", 330, 90),
        ],
      }).map((entry) => entry.items.map((fragment) => fragment.text)),
    ).toEqual([
      ["left normal", "left bold"],
      ["left next"],
      ["right normal", "right bold"],
      ["right next"],
    ]);
  });

  it("uses baselines to join mixed font sizes while retaining source geometry", () => {
    const small = item("small", 40, 90.4, { width: 30, baseline: 100 });
    const large = item("LARGE", 74, 80.8, {
      width: 70,
      fontSize: 24,
      height: 24,
      baseline: 100,
    });
    expect(getTextLines({ width: 612, items: [large, small] })).toEqual([
      { items: [small, large], y: 80.8, height: 24 },
    ]);
  });

  it("sanitizes invalid fragments without mutating inputs or dropping valid ties", () => {
    const source = [
      item("first\u0000\ud800\r\npart 😀", 40, 50, { width: 0, height: 0 }),
      item("second", 40, 50),
      item(" \u0000 ", 40, 60),
      item("invalid x", NaN, 50),
      item("invalid width", 40, 50, { width: -1 }),
      item("invalid font", 40, 50, { fontSize: 0 }),
    ];
    const result = getTextLines({ width: 612, items: source });
    expect(
      result.map((entry) => entry.items.map((fragment) => fragment.text)),
    ).toEqual([["first part 😀", "second"]]);
    expect(result[0].items[0]).not.toBe(source[0]);
    expect(source[0].text).toBe("first\u0000\ud800\r\npart 😀");
    expect(getTextLines({ width: 612, items: [] })).toEqual([]);
  });

  it("reads majority RTL columns from right to left", () => {
    const rtl = { direction: "rtl" as const };
    expect(
      getTextLines({
        width: 612,
        items: [
          item("left first", 40, 50, rtl),
          item("right first", 330, 60, rtl),
          item("left next", 40, 80, rtl),
          item("right next", 330, 90, rtl),
        ],
      }).flatMap((entry) => entry.items.map((fragment) => fragment.text)),
    ).toEqual(["right first", "right next", "left first", "left next"]);
  });

  it("preserves every valid fragment in a dense 100,000-fragment line", () => {
    const fragments = Array.from({ length: 100_000 }, (_, index) =>
      item(String(index), index * 0.001, 50, { width: 0 }),
    );
    const result = getTextLines({ width: 612, items: fragments });
    expect(result).toHaveLength(1);
    expect(result[0].items).toHaveLength(100_000);
    expect(result[0].items[0].text).toBe("0");
    expect(result[0].items[99_999].text).toBe("99999");
  });
});
