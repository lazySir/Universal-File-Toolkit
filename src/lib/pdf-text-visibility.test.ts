import { describe, expect, it } from "vitest";
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { hasUnsupportedTextVisibility } from "./pdf-text-visibility";

type Operation = [number, unknown[]];
const page = { transform: [1, 0, 0, -1, 0, 200], width: 300, height: 200 };
// Literal PDF.js DrawOPS: M=0, L=1, C=2, Q=3, Z=4.
const fullPage = [0, 0, 0, 1, 300, 0, 1, 300, 200, 1, 0, 200, 4];
const small = [0, 25, 25, 1, 100, 25, 1, 100, 100, 1, 25, 100, 4];
const text: Operation = [OPS.showText, [[{ unicode: "Visible text" }]]];
const clip: Operation = [OPS.clip, []];
const evenOdd: Operation = [OPS.eoClip, []];
const save: Operation = [OPS.save, []];
const restore: Operation = [OPS.restore, []];
const endMarked: Operation = [OPS.endMarkedContent, []];
const optional: Operation = [
  OPS.beginMarkedContentProps,
  ["OC", { id: "layer" }],
];
const path = (points: number[], extraPaths: number[][] = []): Operation => [
  OPS.constructPath,
  // An untrusted page-sized min/max must never establish clip safety.
  [
    OPS.endPath,
    [new Float32Array(points), ...extraPaths],
    new Float32Array([0, 0, 300, 200]),
  ],
];
const transform = (...matrix: number[]): Operation => [OPS.transform, matrix];
const risk = (operations: Operation[], geometry = page) =>
  hasUnsupportedTextVisibility(
    {
      fnArray: operations.map(([op]) => op),
      argsArray: operations.map(([, args]) => args),
    },
    OPS,
    geometry,
  );

describe("PDF text visibility and full-page clipping", () => {
  it.each([
    ["nonzero", clip],
    ["even-odd", evenOdd],
  ] as const)(
    "keeps text editable under a full-page %s rectangle",
    (_, rule) => {
      expect(risk([rule, path(fullPage), text])).toBe(false);
    },
  );

  it.each([
    ["negative width", [0, 300, 0, 1, 0, 0, 1, 0, 200, 1, 300, 200, 4]],
    ["negative height", [0, 0, 200, 1, 300, 200, 1, 300, 0, 1, 0, 0, 4]],
    ["opposite winding", [0, 0, 0, 1, 0, 200, 1, 300, 200, 1, 300, 0, 4]],
  ])("accepts a full-page rectangle with %s", (_, points) => {
    expect(risk([evenOdd, path(points as number[]), text])).toBe(false);
  });

  it("accepts the same page after a quarter turn", () => {
    expect(
      risk([clip, path(fullPage), text], {
        transform: [0, 1, 1, 0, 0, 0],
        width: 200,
        height: 300,
      }),
    ).toBe(false);
  });

  it("accepts a local rectangle scaled and translated to the page edges", () => {
    const local = [0, 25, 10, 1, 175, 10, 1, 175, 110, 1, 25, 110, 4];
    expect(
      risk([transform(2, 0, 0, 2, -50, -20), clip, path(local), text]),
    ).toBe(false);
  });

  it.each([
    ["small rectangle", small],
    ["triangle", [0, 0, 0, 1, 300, 0, 1, 150, 200, 4]],
    ["cubic curve", [0, 0, 0, 2, 0, 200, 300, 200, 300, 0, 4]],
    ["quadratic curve", [0, 0, 0, 3, 150, 400, 300, 0, 4]],
    ["unclosed rectangle", fullPage.slice(0, -1)],
    ["rectangle with a hole", [...fullPage, ...small]],
    ["degenerate rectangle", [0, 0, 0, 1, 0, 0, 1, 0, 200, 1, 0, 200, 4]],
    ["NaN coordinate", [0, 0, 0, 1, NaN, 0, 1, 300, 200, 1, 0, 200, 4]],
    [
      "infinite coordinate",
      [0, 0, 0, 1, Infinity, 0, 1, Infinity, 200, 1, 0, 200, 4],
    ],
  ])("rejects %s despite its supplied page-sized bounds", (_, points) => {
    expect(risk([evenOdd, path(points as number[]), text])).toBe(true);
  });

  it("rejects multiple subpaths supplied as separate buffers", () => {
    expect(risk([evenOdd, path(fullPage, [small]), text])).toBe(true);
  });

  it("rejects a sub-millipoint gap at the paper edge without tolerance", () => {
    const edgeGap = [0, 0.0005, 0, 1, 300, 0, 1, 300, 200, 1, 0.0005, 200, 4];
    expect(risk([clip, path(edgeGap), text])).toBe(true);
    expect(risk([evenOdd, path(edgeGap), text])).toBe(true);
  });

  it.each([
    ["rotated diamond", [1, 1, -1, 1, 100, -150]],
    ["sheared parallelogram", [1, 0, 0.5, 1, -50, 0]],
    ["singular transform", [0, 0, 0, 1, 0, 0]],
    ["nonfinite transform", [1, 0, 0, 1, NaN, 0]],
    ["overflowing transformed coordinates", [1e308, 0, 0, 1e308, 0, 0]],
  ])("rejects a %s even when its outer bounds cover the page", (_, matrix) => {
    expect(
      risk([transform(...(matrix as number[])), clip, path(fullPage), text]),
    ).toBe(true);
  });

  it("does not infer a safe rectangle without valid page geometry", () => {
    const operators = {
      fnArray: [OPS.clip, OPS.constructPath, OPS.showText],
      argsArray: [[], path(fullPage)[1], text[1]],
    };
    expect(hasUnsupportedTextVisibility(operators, OPS)).toBe(true);
    expect(risk([clip, path(fullPage), text], { ...page, width: NaN })).toBe(
      true,
    );
  });

  it("rejects finite Float32 coordinates whose finite transform overflows", () => {
    const enormous = [
      0, -1e30, -1e30, 1, 1e30, -1e30, 1, 1e30, 1e30, 1, -1e30, 1e30, 4,
    ];
    expect(
      risk([transform(1e300, 0, 0, 1e300, 0, 0), clip, path(enormous), text]),
    ).toBe(true);
  });

  it("does not let a full-page clip widen an earlier smaller clip", () => {
    expect(risk([clip, path(small), evenOdd, path(fullPage), text])).toBe(true);
  });

  it("keeps an applied clip fixed when the current transform later changes", () => {
    expect(
      risk([clip, path(fullPage), transform(1, 0, 0, 1, 1000, 1000), text]),
    ).toBe(false);
    expect(
      risk([clip, path(small), transform(1, 0, 0, 1, -1000, -1000), text]),
    ).toBe(true);
  });

  it("restores applied clipping and the transform with graphics state", () => {
    expect(risk([save, clip, path(small), restore, text])).toBe(false);
    expect(
      risk([
        save,
        transform(1, 1, -1, 1, 100, -150),
        restore,
        clip,
        path(fullPage),
        text,
      ]),
    ).toBe(false);
  });

  it("clears pending clipping on a matched restore, including a clip before save", () => {
    expect(risk([save, clip, restore, text])).toBe(false);
    expect(risk([clip, save, restore, text])).toBe(false);
  });

  it("keeps pending clipping when an unmatched restore is ignored", () => {
    expect(risk([clip, restore, text])).toBe(true);
  });

  it("does not allow a pending clip to erase an active clip on restore", () => {
    expect(risk([clip, path(small), save, evenOdd, restore, text])).toBe(true);
  });

  it("does not restore optional-content nesting with graphics state", () => {
    expect(risk([optional, save, restore, text])).toBe(true);
    expect(risk([save, optional, endMarked, restore, text])).toBe(false);
    expect(risk([save, optional, restore, endMarked, text])).toBe(false);
  });

  it("keeps outer optional content active when an inner ordinary tag closes", () => {
    const ordinary: Operation = [OPS.beginMarkedContent, ["Span"]];
    expect(risk([optional, ordinary, endMarked, text])).toBe(true);
    expect(risk([ordinary, text, endMarked])).toBe(false);
  });

  it("permits ordinary property tags without treating them as optional layers", () => {
    const ordinary: Operation = [
      OPS.beginMarkedContentProps,
      ["Span", { MCID: 3 }],
    ];
    expect(risk([ordinary, save, restore, text, endMarked])).toBe(false);
  });

  it("keeps outer optional visibility after an inner layer closes", () => {
    expect(risk([optional, optional, endMarked, text])).toBe(true);
    expect(risk([optional, optional, endMarked, endMarked, text])).toBe(false);
  });

  it("does not let a closed layer clear an independent active clip", () => {
    expect(risk([clip, path(small), optional, endMarked, text])).toBe(true);
  });

  it("limits form and group constraints to their graphics scopes", () => {
    const form: Operation = [
      OPS.paintFormXObjectBegin,
      [null, [0, 0, 100, 100]],
    ];
    const endForm: Operation = [OPS.paintFormXObjectEnd, []];
    const group: Operation = [OPS.beginGroup, [{}]];
    const endGroup: Operation = [OPS.endGroup, []];
    expect(risk([form, text, endForm])).toBe(true);
    expect(
      risk([
        [OPS.paintFormXObjectBegin, [null, [0, 0, 300, 200]]],
        text,
        endForm,
      ]),
    ).toBe(true);
    expect(risk([form, endForm, text])).toBe(false);
    expect(risk([group, text, endGroup])).toBe(true);
    expect(risk([group, endGroup, text])).toBe(false);
  });

  it("preserves uncertainty when an annotation can cover earlier text", () => {
    expect(risk([text, [OPS.beginAnnotation, ["annotation"]]])).toBe(true);
  });
});
