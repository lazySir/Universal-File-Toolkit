import { describe, expect, it } from "vitest";
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { hasTextOcclusionRisk } from "./pdf-paint-order";
import type { PositionedText } from "./word-document";

const viewport = [1, 0, 0, -1, 0, 200];
const text: PositionedText = {
  text: "covered",
  x: 30,
  y: 85,
  width: 80,
  height: 20,
  fontSize: 18,
};
const glyphs = [[{ unicode: "covered" }]];
const fill = (bounds: number[]) => [OPS.fill, [], new Float32Array(bounds)];
const risk = (fnArray: number[], argsArray: unknown[][], items = [text]) =>
  hasTextOcclusionRisk({ fnArray, argsArray }, OPS, viewport, items);

describe("PDF text and graphics painting order", () => {
  it("retains normal backgrounds painted before text", () => {
    expect(
      risk([OPS.constructPath, OPS.showText], [fill([0, 0, 300, 200]), glyphs]),
    ).toBe(false);
  });

  it("detects filled shapes drawn over earlier text", () => {
    expect(
      risk(
        [OPS.showText, OPS.constructPath],
        [glyphs, fill([25, 90, 140, 120])],
      ),
    ).toBe(true);
  });

  it("allows disjoint graphics and trailing nonpainting state operations", () => {
    expect(
      risk(
        [
          OPS.showText,
          OPS.constructPath,
          OPS.save,
          OPS.setFillRGBColor,
          OPS.restore,
          OPS.endText,
        ],
        [glyphs, fill([0, 0, 300, 40]), [], ["#ffffff"], [], []],
      ),
    ).toBe(false);
  });

  it("restores transformation state before testing a later graphic", () => {
    expect(
      risk(
        [
          OPS.showText,
          OPS.save,
          OPS.transform,
          OPS.constructPath,
          OPS.restore,
          OPS.constructPath,
        ],
        [
          glyphs,
          [],
          [1, 0, 0, 1, 200, 0],
          fill([25, 90, 140, 120]),
          [],
          fill([25, 90, 140, 120]),
        ],
      ),
    ).toBe(true);
    expect(
      risk(
        [OPS.showText, OPS.save, OPS.transform, OPS.constructPath, OPS.restore],
        [glyphs, [], [1, 0, 0, 1, 200, 0], fill([25, 90, 140, 120]), []],
      ),
    ).toBe(false);
  });

  it("detects transformed images drawn over text but allows them first", () => {
    const transform = [120, 0, 0, 40, 25, 85];
    expect(
      risk(
        [
          OPS.showText,
          OPS.save,
          OPS.transform,
          OPS.paintImageXObject,
          OPS.restore,
        ],
        [glyphs, [], transform, ["image"], []],
      ),
    ).toBe(true);
    expect(
      risk(
        [
          OPS.save,
          OPS.transform,
          OPS.paintImageXObject,
          OPS.restore,
          OPS.showText,
        ],
        [[], transform, ["image"], [], glyphs],
      ),
    ).toBe(false);
  });

  it("does not treat a background before a later text block as an occlusion", () => {
    const later = { ...text, text: "later", y: 155 };
    expect(
      risk(
        [OPS.showText, OPS.constructPath, OPS.showText],
        [glyphs, fill([25, 20, 140, 50]), [[{ unicode: "later" }]]],
        [text, later],
      ),
    ).toBe(false);
  });

  it("preserves uncertainty about transformed form or group paints", () => {
    expect(
      risk(
        [
          OPS.showText,
          OPS.paintFormXObjectBegin,
          OPS.constructPath,
          OPS.paintFormXObjectEnd,
        ],
        [glyphs, [[1, 0, 0, 1, 20, 80]], fill([0, 0, 120, 40]), []],
      ),
    ).toBe(true);
    expect(
      risk(
        [OPS.showText, OPS.beginGroup, OPS.constructPath, OPS.endGroup],
        [glyphs, [{}], fill([0, 0, 10, 10]), []],
      ),
    ).toBe(true);
  });

  it("allows unfilled table outlines and clip-only path construction", () => {
    expect(
      risk(
        [OPS.showText, OPS.constructPath, OPS.constructPath],
        [
          glyphs,
          [OPS.stroke, [], new Float32Array([25, 90, 140, 120])],
          [OPS.endPath, [], new Float32Array([0, 0, 300, 200])],
        ],
      ),
    ).toBe(false);
  });

  it("bounds work for many disjoint paints and text fragments", () => {
    const items = Array.from({ length: 2000 }, () => text);
    const fnArray = [
      OPS.showText,
      ...Array<number>(1000).fill(OPS.constructPath),
    ];
    const argsArray = [
      [[{ unicode: "covered".repeat(2000) }]],
      ...Array.from({ length: 1000 }, () => fill([0, 0, 10, 10])),
    ];
    expect(risk(fnArray, argsArray, items)).toBe(true);
  });
});
