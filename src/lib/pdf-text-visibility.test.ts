import { describe, expect, it } from "vitest";
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  hasUnsupportedTextVisibility,
  type PdfVisibilityFont,
} from "./pdf-text-visibility";
import type { PositionedText } from "./word-document";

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
const show = (value: string): Operation => [
  OPS.showText,
  [[{ unicode: value }]],
];
const risk = (
  operations: Operation[],
  geometry = page,
  items?: readonly PositionedText[],
  fonts?: Readonly<Record<string, PdfVisibilityFont>>,
) =>
  hasUnsupportedTextVisibility(
    {
      fnArray: operations.map(([op]) => op),
      argsArray: operations.map(([, args]) => args),
    },
    OPS,
    geometry,
    items,
    fonts,
  );

describe("PDF text visibility and full-page clipping", () => {
  const body: PositionedText[] = [
    {
      text: "Native Word report",
      x: 40,
      y: 60,
      width: 180,
      height: 14,
      fontSize: 14,
    },
  ];

  it("retains native text inside a Word page clip rounded inward by Float32", () => {
    const wordPage = {
      width: 595.44,
      height: 841.92,
      transform: [1, 0, 0, -1, 0, 841.92],
    };
    const wordClip = [
      0, 0.000008873, 0, 1, 595.44, 0, 1, 595.44, 841.91998291, 1, 0.000008873,
      841.91998291, 4,
    ];
    expect(risk([evenOdd, path(wordClip), text], wordPage)).toBe(true);
    expect(risk([evenOdd, path(wordClip), text], wordPage, body)).toBe(false);
  });

  it("allows a plain rectangular clip only when it encloses every padded text fragment", () => {
    const inside = [0, 30, 110, 1, 240, 110, 1, 240, 150, 1, 30, 150, 4];
    expect(risk([clip, path(inside), text], page, body)).toBe(false);
    expect(
      risk([clip, path(inside), text], page, [
        ...body,
        { ...body[0], text: "Unmatched secret", y: 160 },
      ]),
    ).toBe(true);
    const touchesInk = [0, 40, 110, 1, 220, 110, 1, 220, 140, 1, 40, 140, 4];
    expect(risk([clip, path(touchesInk), text], page, body)).toBe(true);
  });

  const firstCell = [0, 30, 130, 1, 120, 130, 1, 120, 160, 1, 30, 160, 4];
  const secondCell = [0, 150, 130, 1, 260, 130, 1, 260, 160, 1, 150, 160, 4];
  const cellItems: PositionedText[] = [
    { text: "First", x: 40, y: 50, width: 60, height: 10, fontSize: 10 },
    { text: "Second", x: 160, y: 50, width: 80, height: 10, fontSize: 10 },
  ];
  const cells = (first = "First", second = "Second"): Operation[] => [
    save,
    clip,
    path(firstCell),
    show(first),
    restore,
    save,
    clip,
    path(secondCell),
    show(second),
    restore,
  ];

  it("retains native text in separate Word table-cell rectangles", () => {
    expect(risk(cells(), page, cellItems)).toBe(false);
  });

  it("rejects a table-cell clip that trims its own padded text", () => {
    expect(
      risk(cells(), page, [cellItems[0], { ...cellItems[1], x: 149 }]),
    ).toBe(true);
  });

  it("matches repeated cell text by its complete source sequence", () => {
    const repeated = cellItems.map((item) => ({ ...item, text: "Repeated" }));
    expect(risk(cells("Repeated", "Repeated"), page, repeated)).toBe(false);
    expect(
      risk(cells("Repeated", "Repeated"), page, [
        repeated[0],
        { ...repeated[1], x: 149 },
      ]),
    ).toBe(true);
  });

  it.each([
    ["missing source text", "First", "SecondHidden", cellItems],
    ["extra extracted text", "First", "Second", [...cellItems, body[0]]],
    ["different source order", "Second", "First", cellItems],
  ] as const)(
    "does not prove cell clipping safe with %s",
    (_, first, second, items) => {
      expect(risk(cells(first, second), page, items)).toBe(true);
    },
  );

  it("matches normalized glyphs across operation and extracted-run boundaries", () => {
    const operations: Operation[] = [
      save,
      clip,
      path(firstCell),
      [OPS.nextLineShowText, [[{ unicode: "ﬁ" }, -20, { unicode: "r" }]]],
      [OPS.nextLineSetSpacingShowText, [0, 0, [{ unicode: "st " }]]],
      restore,
      save,
      clip,
      path(secondCell),
      [OPS.showSpacedText, [[{ unicode: "Second" }]]],
      restore,
    ];
    expect(
      risk(operations, page, [
        { ...cellItems[0], text: "first" },
        { ...cellItems[0], text: " " },
        { ...cellItems[1], text: "Sec", width: 35 },
        { ...cellItems[1], text: "ond", x: 195, width: 45 },
      ]),
    ).toBe(false);
  });

  it("requires each overlapping extracted fragment to fit its operation clip", () => {
    const operations: Operation[] = [
      clip,
      path(firstCell),
      show("FirstSecond"),
    ];
    expect(risk(operations, page, cellItems)).toBe(true);
  });

  it("does not widen a cell clip when another rectangle is applied", () => {
    expect(
      risk(
        [clip, path(firstCell), clip, path(secondCell), show("FirstSecond")],
        page,
        cellItems,
      ),
    ).toBe(true);
  });

  it("restores rectangular clipping while retaining an outer rectangle", () => {
    const operations: Operation[] = [
      clip,
      path(firstCell),
      save,
      clip,
      path(small),
      restore,
      show("First"),
      show("Second"),
    ];
    expect(
      risk(operations.slice(0, -1), page, [
        cellItems[0],
        { ...body[0], text: "" },
      ]),
    ).toBe(false);
    expect(risk(operations, page, cellItems)).toBe(true);
  });

  it("does not prove a cell operation with invalid or rotated geometry safe", () => {
    expect(
      risk(cells(), page, [cellItems[0], { ...cellItems[1], width: NaN }]),
    ).toBe(true);
    expect(
      risk(cells(), page, [cellItems[0], { ...cellItems[1], angle: 90 }]),
    ).toBe(true);
  });

  it("protects tiny edge text even when exact operation matching succeeds", () => {
    expect(
      risk(cells(), page, [
        cellItems[0],
        {
          ...cellItems[1],
          x: 150.0001,
          width: 0.0002,
          height: 0.0002,
          fontSize: 0.0002,
        },
      ]),
    ).toBe(true);
  });

  const embeddedFont = {
    isType3Font: false,
    missingFile: false,
    isInvalidPDFjsFont: false,
  };
  const unpaintedSpace: Operation = [
    OPS.showText,
    [[{ unicode: " ", fontChar: " ", isInFont: false, isSpace: true }]],
  ];
  const cellsWithSpace = (): Operation[] => {
    const operations = cells();
    operations.splice(4, 0, [OPS.setFont, ["embedded", 10]], unpaintedSpace);
    return operations;
  };

  it("ignores a missing embedded-font whitespace glyph that PDF.js cannot paint", () => {
    expect(
      risk(cellsWithSpace(), page, cellItems, { embedded: embeddedFont }),
    ).toBe(false);
    expect(risk(cellsWithSpace(), page, cellItems)).toBe(true);
  });

  it.each([
    ["Type3", { ...embeddedFont, isType3Font: true }],
    ["missing font", { ...embeddedFont, missingFile: true }],
    ["invalid font", { ...embeddedFont, isInvalidPDFjsFont: true }],
  ])("keeps whitespace clipping uncertain for a %s", (_, font) => {
    expect(risk(cellsWithSpace(), page, cellItems, { embedded: font })).toBe(
      true,
    );
  });

  it("does not ignore an in-font whitespace glyph that can have visible ink", () => {
    const operations = cellsWithSpace();
    operations[5] = [
      OPS.showText,
      [[{ unicode: " ", fontChar: "X", isInFont: true }]],
    ];
    expect(risk(operations, page, cellItems, { embedded: embeddedFont })).toBe(
      true,
    );
  });

  it("does not ignore missing-font glyphs containing nonwhitespace native text", () => {
    const operations = cellsWithSpace();
    operations[5] = [OPS.showText, [[{ unicode: "Hidden", isInFont: false }]]];
    expect(risk(operations, page, cellItems, { embedded: embeddedFont })).toBe(
      true,
    );
  });

  it("restores the font used to prove an empty operation cannot paint", () => {
    const operations = cellsWithSpace();
    operations.splice(5, 0, save, [OPS.setFont, ["unknown", 10]], restore);
    expect(risk(operations, page, cellItems, { embedded: embeddedFont })).toBe(
      false,
    );
    const restoredUnknown = cellsWithSpace();
    restoredUnknown.splice(4, 0, [OPS.setFont, ["unknown", 10]], save);
    restoredUnknown.splice(7, 0, restore);
    expect(
      risk(restoredUnknown, page, cellItems, { embedded: embeddedFont }),
    ).toBe(true);
  });

  it("uses font changes in graphics-state dictionaries for the no-ink proof", () => {
    const operations = cellsWithSpace();
    operations.splice(5, 0, [OPS.setGState, [[["Font", ["unknown", 10]]]]]);
    expect(risk(operations, page, cellItems, { embedded: embeddedFont })).toBe(
      true,
    );
    operations[4] = [OPS.setGState, [[["Font", ["embedded", 10]]]]];
    operations.splice(5, 1);
    expect(risk(operations, page, cellItems, { embedded: embeddedFont })).toBe(
      false,
    );
  });

  it.each([
    ["unknown path", [evenOdd, path(firstCell, [small])]],
    ["pending clip", [clip]],
    ["optional content", [optional]],
    ["Form bounds", [[OPS.paintFormXObjectBegin, [null, [0, 0, 300, 200]]]]],
  ] satisfies [string, Operation[]][])(
    "keeps %s constraints on unpainted whitespace",
    (_, constraint) => {
      const operations = cellsWithSpace();
      operations.splice(5, 0, ...constraint);
      expect(
        risk(operations, page, cellItems, { embedded: embeddedFont }),
      ).toBe(true);
    },
  );

  it("never relaxes paper-edge clips that could hide tiny text or text overhang", () => {
    const edge = [0, 0.0005, 0, 1, 300, 0, 1, 300, 200, 1, 0.0005, 200, 4];
    const tiny = [
      {
        ...body[0],
        text: "tiny secret",
        x: 0.0001,
        y: 100,
        width: 0.0002,
        height: 0.0002,
        fontSize: 0.0002,
      },
    ];
    expect(risk([evenOdd, path(edge), text], page, tiny)).toBe(true);
    expect(
      risk([evenOdd, path(edge), text], page, [{ ...body[0], x: 1 }]),
    ).toBe(true);
  });

  it.each([
    ["empty text", []],
    ["only whitespace", [{ ...body[0], text: "  " }]],
    ["rotated text", [{ ...body[0], angle: 90 }]],
    ["nonfinite angle", [{ ...body[0], angle: NaN }]],
    ["nonfinite position", [{ ...body[0], x: Infinity }]],
    ["missing width", [{ ...body[0], width: 0 }]],
    ["negative height", [{ ...body[0], height: -1 }]],
    ["invalid font size", [{ ...body[0], fontSize: NaN }]],
  ] as const)("does not use %s as proof of text containment", (_, items) => {
    const inset = [0, 1, 1, 1, 299, 1, 1, 299, 199, 1, 1, 199, 4];
    expect(risk([clip, path(inset), text], page, items)).toBe(true);
  });

  it("keeps partial clips, holes and optional layers unsafe even with text bounds", () => {
    expect(risk([clip, path(small), text], page, body)).toBe(true);
    expect(risk([evenOdd, path(fullPage, [small]), text], page, body)).toBe(
      true,
    );
    expect(risk([optional, text, endMarked], page, body)).toBe(true);
  });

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
