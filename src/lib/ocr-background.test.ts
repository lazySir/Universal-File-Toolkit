import { describe, expect, it } from "vitest";
import { cleanOcrBackground } from "./ocr-background";
import type { OcrBackgroundImage, OcrBackgroundLine } from "./ocr-background";

const PAPER = [244, 241, 232, 255];
const INK = [28, 34, 41, 255];
function image(width = 100, height = 70): OcrBackgroundImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4)
    data.set(PAPER, offset);
  return { width, height, data };
}
function rectangle(
  page: OcrBackgroundImage,
  left: number,
  top: number,
  width: number,
  height: number,
  color: number[],
) {
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + width; x++)
      page.data.set(color, (y * page.width + x) * 4);
  }
}
function pixel(data: Uint8ClampedArray, width: number, x: number, y: number) {
  return [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
}
function text(
  page: OcrBackgroundImage,
  left = 20,
  top = 18,
  color = INK,
): OcrBackgroundLine {
  // Two hollow glyphs with separate crossbars, including a light edge pixel.
  for (const start of [left, left + 14]) {
    rectangle(page, start, top, 2, 18, color);
    rectangle(page, start + 8, top, 2, 18, color);
    rectangle(page, start, top, 10, 2, color);
    rectangle(page, start, top + 8, 10, 2, color);
  }
  rectangle(page, left + 2, top + 2, 1, 1, [241, 238, 229, 255]);
  return {
    text: "中文",
    bbox: { x0: left, y0: top, x1: left + 24, y1: top + 18 },
  };
}
function region(
  data: Uint8ClampedArray,
  width: number,
  box: OcrBackgroundLine["bbox"],
) {
  const values: number[] = [];
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++)
      values.push(...pixel(data, width, x, y));
  }
  return values;
}

describe("conservative OCR background cleaning", () => {
  it("removes verified text and its antialiasing while preserving table borders and graphics byte for byte", () => {
    const page = image();
    const line = text(page);
    rectangle(page, 5, 8, 80, 1, INK);
    rectangle(page, 5, 49, 80, 1, INK);
    rectangle(page, 5, 8, 1, 42, INK);
    rectangle(page, 84, 8, 1, 42, INK);
    rectangle(page, 67, 21, 10, 9, [19, 99, 170, 255]);
    const original = new Uint8ClampedArray(page.data);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([0]);
    expect(cleaned.preservedLineIndexes).toEqual([]);
    expect(page.data).toEqual(original);
    for (let y = 0; y < page.height; y++) {
      for (let x = 0; x < page.width; x++) {
        const inside = x >= 20 && x < 44 && y >= 18 && y < 36;
        expect(pixel(cleaned.pixels, page.width, x, y)).toEqual(
          inside ? PAPER : pixel(original, page.width, x, y),
        );
      }
    }
  });
  it("handles a single ink color on a uniform colored background", () => {
    const page = image();
    const line = text(page, 20, 18, [20, 80, 160, 255]);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([0]);
    expect(cleaned.editableLineColors).toEqual(["1450A0"]);
    expect(region(cleaned.pixels, page.width, line.bbox)).toEqual(
      Array.from({ length: 24 * 18 }, () => PAPER).flat(),
    );
  });
  it("excludes whitespace from the number of foreground glyphs required for a line", () => {
    const page = image();
    const line = { ...text(page), text: " 中     文 \n" };
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([0]);
    expect(cleaned.editableLineColors).toEqual(["1C2229"]);
  });
  it("counts lowercase s when checking that enough foreground glyphs explain a line", () => {
    const page = image();
    const line = { ...text(page), text: "sssssssss" };
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.editableLineColors).toEqual([]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("cleans a one-pixel antialiased fringe just outside OCR ink bounds", () => {
    const page = image();
    const line = text(page);
    rectangle(page, 19, 20, 1, 12, [180, 179, 173, 255]);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([0]);
    expect(pixel(cleaned.pixels, page.width, 19, 25)).toEqual(PAPER);
    expect(pixel(page.data, page.width, 19, 25)).toEqual([180, 179, 173, 255]);
  });
  it("keeps a whole line unchanged when a table rule crosses its text", () => {
    const page = image();
    const line = text(page);
    rectangle(page, 10, 26, 60, 1, INK);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.preservedLineIndexes).toEqual([0]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("rejects a rule completely inside the box before erasing any glyphs", () => {
    const page = image();
    const line = text(page);
    rectangle(page, 20, 26, 24, 1, INK);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("preserves a vertical rule contained in the text box", () => {
    const page = image();
    const line = text(page);
    rectangle(page, 32, 18, 1, 18, INK);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it.each(["solid square", "checkbox", "short rule"])(
    "preserves a detached same-ink %s fully inside an OCR line",
    (kind) => {
      const page = image();
      const line = text(page);
      if (kind === "solid square") {
        rectangle(page, 37, 21, 3, 3, INK);
      } else {
        line.bbox.x0 = 10;
        if (kind === "checkbox") {
          rectangle(page, 11, 23, 6, 1, INK);
          rectangle(page, 11, 28, 6, 1, INK);
          rectangle(page, 11, 23, 1, 6, INK);
          rectangle(page, 16, 23, 1, 6, INK);
        } else rectangle(page, 11, 26, 6, 1, INK);
      }
      const cleaned = cleanOcrBackground(page, [line]);
      expect(cleaned.editableLineIndexes).toEqual([]);
      expect(cleaned.editableLineColors).toEqual([]);
      expect(cleaned.preservedLineIndexes).toEqual([0]);
      expect(cleaned.pixels).toEqual(page.data);
    },
  );
  it.each([
    "ring texture",
    "inner texture",
    "mixed ink",
    "transparency",
    "solid graphics",
  ])("preserves ambiguous %s without partial erasure", (kind) => {
    const page = image();
    const line = text(page);
    if (kind === "ring texture") rectangle(page, 18, 18, 1, 18, INK);
    if (kind === "inner texture") {
      for (let y = 20; y < 34; y += 3) {
        for (let x = 23; x < 41; x += 3) rectangle(page, x, y, 1, 1, INK);
      }
    }
    if (kind === "mixed ink")
      rectangle(page, 20, 18, 2, 18, [180, 10, 20, 255]);
    if (kind === "transparency") rectangle(page, 24, 22, 1, 1, [0, 0, 0, 127]);
    if (kind === "solid graphics") rectangle(page, 20, 18, 24, 18, INK);
    const cleaned = cleanOcrBackground(page, [line]);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.preservedLineIndexes).toEqual([0]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("keeps overlapping OCR lines intact so one cannot erase the other's preserved image", () => {
    const page = image();
    const line = text(page);
    const cleaned = cleanOcrBackground(page, [
      line,
      { ...line, text: "uncertain", bbox: { x0: 30, y0: 20, x1: 60, y1: 40 } },
    ]);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.preservedLineIndexes).toEqual([0, 1]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("commits independent safe lines while retaining every unsafe line's original pixels", () => {
    const page = image(110, 100);
    const first = text(page, 20, 12);
    const second = text(page, 20, 57);
    rectangle(page, 20, 65, 24, 1, INK);
    const cleaned = cleanOcrBackground(page, [first, second]);
    expect(cleaned.editableLineIndexes).toEqual([0]);
    expect(cleaned.preservedLineIndexes).toEqual([1]);
    expect(region(cleaned.pixels, page.width, second.bbox)).toEqual(
      region(page.data, page.width, second.bbox),
    );
  });
  it("preserves boxes at the image edge and foreground lacking enough text evidence", () => {
    const page = image();
    const edge = text(page, 0, 0);
    const empty = { text: "missing", bbox: { x0: 60, y0: 20, x1: 84, y1: 38 } };
    const cleaned = cleanOcrBackground(page, [edge, empty]);
    expect(cleaned.preservedLineIndexes).toEqual([0, 1]);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("rejects invalid bounds and allocation limits", () => {
    const page = image();
    expect(() => cleanOcrBackground({ ...page, width: 4097 }, [])).toThrow(
      RangeError,
    );
    expect(() =>
      cleanOcrBackground({ ...page, data: new Uint8ClampedArray(4) }, []),
    ).toThrow(RangeError);
    expect(() =>
      cleanOcrBackground(page, [
        { text: "bad", bbox: { x0: NaN, y0: 1, x1: 2, y1: 3 } },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      cleanOcrBackground(page, [
        { text: "bad", bbox: { x0: 1, y0: 1, x1: 101, y1: 3 } },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      cleanOcrBackground(
        page,
        Array.from({ length: 10001 }, () => ({
          text: "x",
          bbox: { x0: 1, y0: 1, x1: 2, y1: 3 },
        })),
      ),
    ).toThrow(RangeError);
    expect(() =>
      cleanOcrBackground(page, [
        { text: "x".repeat(500001), bbox: { x0: 1, y0: 1, x1: 2, y1: 3 } },
      ]),
    ).toThrow(RangeError);
  });
  it("bounds repeated-box work by preserving the page", () => {
    const page = image(200, 200);
    const lines = Array.from({ length: 500 }, () => ({
      text: "x",
      bbox: { x0: 1, y0: 1, x1: 199, y1: 199 },
    }));
    const cleaned = cleanOcrBackground(page, lines);
    expect(cleaned.editableLineIndexes).toEqual([]);
    expect(cleaned.preservedLineIndexes).toHaveLength(500);
    expect(cleaned.pixels).toEqual(page.data);
  });
  it("checks cancellation during pixel analysis and never mutates the source", () => {
    const page = image(500, 500);
    const original = new Uint8ClampedArray(page.data);
    let calls = 0;
    const cancel = new DOMException("cancelled", "AbortError");
    expect(() =>
      cleanOcrBackground(
        page,
        [{ text: "sample", bbox: { x0: 20, y0: 20, x1: 480, y1: 480 } }],
        () => {
          if (++calls === 5) throw cancel;
        },
      ),
    ).toThrow(cancel);
    expect(calls).toBe(5);
    expect(page.data).toEqual(original);
  });
});
