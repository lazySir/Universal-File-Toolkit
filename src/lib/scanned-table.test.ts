import { describe, expect, it } from "vitest";
import {
  findAsideGap,
  recoverAsideLine,
  findScannedGrid,
  recoverScanTable,
} from "./scanned-table";
import type { OcrBox, OcrPage } from "./ocr";
import { positionOcrText } from "./pdf-conversion";
import { ruledTables } from "./ruled-tables";

const paper = { width: 200, height: 160 };
function sample(thickness = 3) {
  const width = 401,
    height = 320;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  function rect(x: number, y: number, w: number, h: number, level = 22) {
    for (let i = y; i < y + h; i++)
      for (let j = x; j < x + w; j++)
        data.set([level, level, level, 255], (i * width + j) * 4);
  }
  function grid() {
    for (const x of [20, 220, 370]) rect(x, 60, thickness, 200 + thickness);
    for (const y of [60, 160, 260]) rect(20, y, 350 + thickness, thickness);
  }
  const ink = () => {
    rect(44, 85, 15, 23);
    rect(260, 85, 15, 23);
    rect(45, 191, 12, 23);
  };
  return { image: { data, width, height }, rect, grid, ink };
}

function box(
  text: string,
  x: number,
  y: number,
  w = 15,
  confidence = 92,
): OcrBox {
  return { text, confidence, bbox: { x0: x, y0: y, x1: x + w, y1: y + 23 } };
}
function pageWith(lines: OcrPage["lines"], confidence = 92): OcrPage {
  return { lines, text: lines.map((l) => l.text).join("\n"), confidence };
}
function cropText() {
  return pageWith(
    [
      {
        ...box("项 目 Count\n", 24, 25, 231),
        words: [box("项", 24, 25), box("目", 45, 25), box("Count", 240, 25)],
      },
      { ...box("3", 25, 131), words: [box("3", 25, 131)] },
    ],
    89,
  );
}

function fixture() {
  const { image, grid, ink } = sample();
  grid();
  ink();
  const scan = findScannedGrid(image, paper)!;
  const original = pageWith([
    box("Heading", 32, 10),
    box("EEE", 24, 87, 344, 45),
    box("3", 45, 191),
    box("Footer", 32, 280),
  ]);
  return { original, scan, image };
}

describe("scanned ruled tables", () => {
  it.each([1, 3, 4])(
    "clears only a separate grid crop, with %i-pixel rules",
    (thickness) => {
      const { image, grid, ink, rect } = sample(thickness);
      grid();
      ink();
      rect(40, 20, 240, 2);
      const copy = image.data.slice();
      const scan = findScannedGrid(image, paper)!;
      expect(scan).toMatchObject({
        left: 20,
        top: 60,
        width: 350 + thickness,
        height: 200 + thickness,
      });
      expect(scan.rules).toHaveLength(6);
      expect(scan.rules.find((r) => r.vertical)?.at).toBeCloseTo(
        ((20 + thickness / 2) * 200) / 401,
      );
      expect(scan.rules.find((r) => !r.vertical)?.at).toBeCloseTo(
        (60 + thickness / 2) / 2,
      );
      expect(scan.pixels[0]).toBe(255);
      expect(scan.pixels[(25 * scan.width + 24) * 4]).toBe(22);
      expect(scan.pixels[(25 * scan.width + 200) * 4]).toBe(255);
      expect(image.data.every((byte, i) => byte === copy[i])).toBe(true);
    },
  );
  it("splits a single OCR row into cells and preserves the surrounding text exactly once", () => {
    const { original, scan, image } = fixture();
    const recovered = recoverScanTable(scan, original, cropText())!;
    expect(recovered.lines.map((l) => l.text)).toEqual([
      "Heading",
      "项目",
      "Count",
      "3",
      "Footer",
    ]);
    expect(recovered.confidence).toBe(89);
    expect(original.lines[1].text).toBe("EEE");
    const items = positionOcrText(recovered, image, paper);
    const [table] = ruledTables({
      number: 1,
      ...paper,
      items,
      rules: scan.rules,
    });
    expect(
      table.rows.map((row) =>
        row.map((c) =>
          c.lines.flatMap((l) => l.items.map((item) => item.text)).join(""),
        ),
      ),
    ).toEqual([
      ["项目", "Count"],
      ["3", ""],
    ]);
  });
  it.each([
    "paragraphs",
    "underlines",
    "axes",
    "empty form",
    "broken divider",
    "touching text",
    "filled background",
    "dangling line",
    "thick bars",
  ])("ignores %s", (kind) => {
    const { image, rect, grid, ink } = sample(kind === "thick bars" ? 14 : 3);
    if (kind !== "empty form") ink();
    if (kind === "underlines" || kind === "axes") {
      for (const y of [60, 160, 260]) rect(20, y, 353, 3);
      if (kind === "axes") rect(20, 60, 3, 203);
    } else if (kind !== "paragraphs") grid();
    if (kind === "broken divider") rect(220, 112, 3, 17, 255);
    if (kind === "touching text") rect(209, 90, 11, 25);
    if (kind === "filled background") rect(26, 66, 188, 88, 185);
    if (kind === "dangling line") rect(81, 60, 2, 74);
    expect(findScannedGrid(image, paper)).toBeUndefined();
  });
  it("does not choose between two independent grids", () => {
    const { image, rect, ink, grid } = sample();
    grid();
    ink();
    for (const x of [40, 150, 280]) rect(x, 1, 1, 53);
    for (const y of [1, 26, 53]) rect(40, y, 241, 1);
    expect(findScannedGrid(image, paper)).toBeUndefined();
  });
  it("skips invalid raster data, excess pixel or stroke counts and invalid page sizes", () => {
    const { image, rect } = sample();
    for (const width of [-1, 0, NaN, 3.5, 4097])
      expect(findScannedGrid({ ...image, width }, paper)).toBeUndefined();
    expect(
      findScannedGrid({ ...image, width: 4000, height: 4000 }, paper),
    ).toBeUndefined();
    expect(
      findScannedGrid({ ...image, data: image.data.slice(1) }, paper),
    ).toBeUndefined();
    expect(findScannedGrid(image, { width: 0, height: 100 })).toBeUndefined();
    for (let y = 0; y < 320; y += 2)
      for (let x = 0; x < 350; x += 65) rect(x, y, 55, 1);
    expect(findScannedGrid(image, paper)).toBeUndefined();
  });
  it("checks cancellation during pixel analysis without modifying the raster", () => {
    const { image, grid, ink } = sample();
    grid();
    ink();
    const copy = image.data.slice();
    let visits = 0;
    expect(() =>
      findScannedGrid(image, paper, () => {
        if (++visits === 4) throw new Error("cancelled");
      }),
    ).toThrow("cancelled");
    expect(image.data.every((byte, i) => byte === copy[i])).toBe(true);
  });
  it.each([
    "missing ink",
    "invented text",
    "crossing word",
    "missing word",
    "missing baseline number",
    "expanded baseline number",
    "lost low confidence name",
    "outside prose",
    "crossing paragraph",
    "poor confidence",
  ])("preserves the first pass for %s", (kind) => {
    const { original, scan } = fixture();
    const crop = cropText();
    if (kind === "missing ink") crop.lines.pop();
    if (kind === "invented text") crop.lines.push(box("fake", 260, 133));
    if (kind === "crossing word")
      crop.lines[0].words![2] = box("Count", 191, 25);
    if (kind === "missing word") crop.lines[0].words!.pop();
    if (kind === "missing baseline number")
      original.lines[2] = box("38", 45, 191);
    if (kind === "expanded baseline number") crop.lines[1] = box("38", 25, 131);
    if (kind === "lost low confidence name")
      original.lines[2] = box("Bob", 45, 191, 12, 60);
    if (kind === "outside prose") original.lines.push(box("Beside", 375, 81));
    if (kind === "crossing paragraph")
      original.lines.push(box("Above", 40, 50));
    if (kind === "poor confidence") crop.confidence = 37;
    expect(recoverScanTable(scan, original, crop)).toBeUndefined();
  });
  it("can restore a missed character in a cross-column line without discarding the first reading", () => {
    const { original, scan } = fixture();
    original.lines[1] = box("项 Count", 44, 85, 231);
    expect(
      recoverScanTable(scan, original, cropText())?.lines.map(
        (line) => line.text,
      ),
    ).toContain("项目");
  });
});

describe("prose beside a scanned grid", () => {
  const note = () =>
    pageWith([
      box("Heading", 20, 10),
      box("Start", 415, 78, 80),
      box("3", 45, 191),
      box("End", 418, 195, 52),
    ]);
  it("uses the open space between aligned lines outside the grid and keeps the page reading", () => {
    const { scan } = fixture();
    const original = note();
    const gap = findAsideGap(scan, original, 620)!;
    expect(gap).toEqual({ left: 373, top: 101, width: 247, height: 94 });
    const merged = recoverAsideLine(
      gap,
      original,
      pageWith([box("Middle", 414, 137, 90)], 89),
    )!;
    expect(merged.lines.map((l) => l.text).sort()).toEqual([
      "3",
      "End",
      "Heading",
      "Middle",
      "Start",
    ]);
    expect(merged.confidence).toBe(89);
    expect(original.lines).toHaveLength(4);
    expect(
      findAsideGap(
        { ...scan, left: 520 },
        pageWith([original.lines[1], original.lines[3]]),
        930,
      ),
    ).toEqual({ left: 0, top: 101, width: 520, height: 94 });
  });
  it("skips an unaligned note or a gap crossed by existing text", () => {
    const { scan } = fixture();
    const original = note();
    original.lines[3] = box("End", 545, 195);
    expect(findAsideGap(scan, original, 620)).toBeUndefined();
    const crossed = note();
    crossed.lines.push(box("Crossing", 350, 145, 120));
    expect(findAsideGap(scan, crossed, 620)).toBeUndefined();
  });
  it.each([
    [box("Overlaps", 415, 93)],
    [box("Wrong side", 342, 137)],
    [box("Unclear", 418, 137, 52, 55)],
    [box("Duplicate", 415, 122), box("Duplicate", 415, 152)],
  ])("ignores an ambiguous or unverified extra reading %j", (...lines) => {
    const gap = { left: 373, top: 101, width: 247, height: 94 };
    expect(recoverAsideLine(gap, note(), pageWith(lines))).toBeUndefined();
  });
});
