import { describe, expect, it } from "vitest";
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { analyzePdfPaint, hasTextOcclusionRisk } from "./pdf-paint-order";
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

  it("does not mistake a table divider through an extracted gap for covered letters", () => {
    const left = { ...text, text: "Project", x: 30, width: 50 };
    const gap = { ...text, text: " ", x: 80, width: 100 };
    const right = { ...text, text: "Count", x: 180, width: 45 };
    expect(
      risk(
        [OPS.showText, OPS.showText, OPS.constructPath],
        [
          [[{ unicode: "Project" }]],
          [[{ unicode: "Count" }]],
          fill([149.75, 90, 150.25, 120]),
        ],
        [left, gap, right],
      ),
    ).toBe(false);
    expect(
      risk(
        [OPS.showText, OPS.showText, OPS.constructPath],
        [
          [[{ unicode: "Project" }]],
          [[{ unicode: "Count" }]],
          fill([29, 90, 81, 120]),
        ],
        [left, gap, right],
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

  it.each([OPS.stroke, OPS.closeStroke])(
    "detects a later thick stroke (%s) even when its path bounds have zero height",
    (operation) => {
      const path = [
        operation,
        [new Float32Array([0, 20, 107, 0, 20, 107, 1, 210, 107])],
        new Float32Array([20, 107, 210, 107]),
      ];
      expect(
        risk(
          [OPS.showText, OPS.setLineWidth, OPS.constructPath],
          [glyphs, [32], path],
        ),
      ).toBe(true);
      expect(
        risk(
          [OPS.setLineWidth, OPS.constructPath, OPS.showText],
          [[32], path, glyphs],
        ),
      ).toBe(false);
    },
  );

  it.each([OPS.stroke, OPS.closeStroke])(
    "retains uncertainty for a standalone later stroke (%s)",
    (operation) => {
      expect(risk([OPS.showText, operation], [glyphs, []])).toBe(true);
      expect(risk([operation, OPS.showText], [[], glyphs])).toBe(false);
    },
  );

  it("allows table outlines painted before text and later clip-only paths", () => {
    expect(
      risk(
        [OPS.constructPath, OPS.showText, OPS.constructPath],
        [
          [OPS.stroke, [], new Float32Array([25, 90, 140, 120])],
          glyphs,
          [OPS.endPath, [], new Float32Array([0, 0, 300, 200])],
        ],
      ),
    ).toBe(false);
  });

  const stroke = (path: number[], op: number = OPS.stroke) => [
    op,
    [new Float32Array(path)],
    new Float32Array([0, 0, 300, 200]),
  ];

  it("keeps text inside a disjoint later rectangle and beside a hairline", () => {
    expect(
      risk(
        [OPS.showText, OPS.setLineWidth, OPS.constructPath, OPS.constructPath],
        [
          glyphs,
          [0],
          stroke([0, 10, 60, 1, 180, 60, 1, 180, 150, 1, 10, 150, 4]),
          stroke([0, 120, 40, 0, 120, 40, 1, 120, 180]),
        ],
      ),
    ).toBe(false);
  });

  it("restores line width and accounts for transformed square caps and ink overhang", () => {
    const near = stroke([0, 120, 100, 1, 250, 100]);
    const operations = [
      OPS.showText,
      OPS.setLineWidth,
      OPS.save,
      OPS.setGState,
      OPS.restore,
      OPS.constructPath,
    ];
    expect(risk(operations, [glyphs, [1], [], [[["LW", 26]]], [], near])).toBe(
      false,
    );
    expect(risk(operations, [glyphs, [26], [], [[["LW", 1]]], [], near])).toBe(
      true,
    );
    expect(
      risk(
        [OPS.showText, OPS.setGState, OPS.transform, OPS.constructPath],
        [
          glyphs,
          [[["LW", 12]]],
          [2, 0, 0, 1, 0, 0],
          stroke([0, 60, 100, 1, 90, 100]),
        ],
      ),
    ).toBe(true);
    expect(
      risk(
        [OPS.showText, OPS.constructPath],
        [glyphs, stroke([0, 113, 100, 1, 260, 100])],
      ),
    ).toBe(true);
  });

  it("checks every subpath and keeps malformed or unproven paths unsafe", () => {
    const disjoint = [0, 5, 20, 1, 220, 20];
    for (const data of [
      [...disjoint, 0, 20, 100, 1, 180, 100],
      [...disjoint, 2],
      [0, 10, 5, 1, 150, 25],
      [0, 10, 50, 1, 90, 50, 1, 90, 40, 4],
      [0, 10, 5, 1, NaN, 5],
    ])
      expect(
        risk([OPS.showText, OPS.constructPath], [glyphs, stroke(data)]),
      ).toBe(true);
    expect(
      risk(
        [OPS.showText, OPS.transform, OPS.constructPath],
        [glyphs, [1, 0.25, 0, 1, 0, 0], stroke(disjoint)],
      ),
    ).toBe(true);
    expect(
      risk(
        [OPS.showText, OPS.setLineWidth, OPS.constructPath],
        [glyphs, [NaN], stroke(disjoint)],
      ),
    ).toBe(true);
  });

  it("includes the stroke of a combined fill and stroke paint", () => {
    const path = [
      OPS.fillStroke,
      [new Float32Array([0, 15, 80, 1, 170, 80, 1, 170, 85, 1, 15, 85, 4])],
      new Float32Array([15, 80, 170, 85]),
    ];
    expect(
      risk(
        [OPS.showText, OPS.setLineWidth, OPS.constructPath],
        [glyphs, [40], path],
      ),
    ).toBe(true);
  });

  it("collects solid visible rules only, with page transforms and saved state", () => {
    const rule = stroke([0, 20, 40, 1, 120, 40]);
    const rect = [
      OPS.eoFill,
      [new Float32Array([0, 10, 15, 1, 11, 15, 1, 11, 120, 1, 10, 120, 4])],
      new Float32Array([10, 15, 11, 120]),
    ];
    const operations: [number, unknown[]][] = [
      [OPS.save, []],
      [OPS.transform, [2, 0, 0, 2, 15, 10]],
      [OPS.constructPath, rule],
      [OPS.restore, []],
      [OPS.constructPath, rect],
      [OPS.save, []],
      [OPS.clip, []],
      [OPS.constructPath, [OPS.endPath]],
      [OPS.constructPath, rule],
      [OPS.restore, []],
      [OPS.beginMarkedContentProps, ["OC", {}]],
      [OPS.constructPath, rect],
      [OPS.endMarkedContent, []],
      [OPS.save, []],
      [OPS.setDash, [[2, 2], 0]],
      [OPS.constructPath, rule],
      [OPS.restore, []],
      [OPS.save, []],
      [OPS.setGState, [[["CA", 0]]]],
      [OPS.constructPath, rule],
      [OPS.restore, []],
      [OPS.setFillRGBColor, ["#ffffff"]],
      [OPS.transform, [1, 0, 0, 1, 100, 0]],
      [OPS.constructPath, rect],
      [OPS.setStrokeTransparent, []],
      [OPS.constructPath, rule],
      [OPS.showText, glyphs],
    ];
    const result = analyzePdfPaint(
      {
        fnArray: operations.map(([op]) => op),
        argsArray: operations.map(([, args]) => args),
      },
      OPS,
      viewport,
      [text],
    );
    expect(result).toEqual({
      occluded: false,
      rules: [
        { vertical: false, at: 110, start: 55, end: 255 },
        { vertical: true, at: 10.5, start: 80, end: 185 },
      ],
    });
  });

  it("forgets rules covered by later rectangles and images within their clip", () => {
    const rect = (op: number, bottom: number, top: number) => [
      op,
      [
        new Float32Array([
          0,
          0,
          bottom,
          1,
          140,
          bottom,
          1,
          140,
          top,
          1,
          0,
          top,
          4,
        ]),
      ],
      new Float32Array([0, bottom, 140, top]),
    ];
    const operations: [number, unknown[]][] = [
      [OPS.constructPath, stroke([0, 20, 40, 1, 120, 40])],
      [OPS.constructPath, stroke([0, 20, 80, 1, 120, 80])],
      [OPS.constructPath, stroke([0, 20, 120, 1, 120, 120])],
      [OPS.save, []],
      [OPS.clip, []],
      [OPS.constructPath, rect(OPS.endPath, 0, 60)],
      [OPS.setFillRGBColor, ["#ffffff"]],
      [OPS.constructPath, rect(OPS.fill, 0, 200)],
      [OPS.restore, []],
      [OPS.transform, [160, 0, 0, 30, -10, 100]],
      [OPS.paintImageXObject, ["image"]],
      [OPS.showText, glyphs],
    ];
    expect(
      analyzePdfPaint(
        {
          fnArray: operations.map(([op]) => op),
          argsArray: operations.map(([, args]) => args),
        },
        OPS,
        viewport,
        [text],
      ),
    ).toEqual({
      occluded: false,
      rules: [{ vertical: false, at: 120, start: 20, end: 120 }],
    });
  });

  it("drops a divider painted out by a solid white stroke but keeps later borders", () => {
    const rule = stroke([0, 20, 40, 1, 120, 40]);
    const other = stroke([0, 20, 70, 1, 120, 70]);
    const result = analyzePdfPaint(
      {
        fnArray: [
          OPS.constructPath,
          OPS.save,
          OPS.setStrokeRGBColor,
          OPS.constructPath,
          OPS.restore,
          OPS.constructPath,
          OPS.setStrokeTransparent,
          OPS.constructPath,
          OPS.showText,
        ],
        argsArray: [rule, [], ["#ffffff"], rule, [], other, [], other, glyphs],
      },
      OPS,
      viewport,
      [text],
    );
    expect(result.rules).toEqual([
      { vertical: false, at: 130, start: 20, end: 120 },
    ]);
  });

  it("does not erase an existing border with a transparent fill", () => {
    const result = analyzePdfPaint(
      {
        fnArray: [
          OPS.constructPath,
          OPS.setFillTransparent,
          OPS.constructPath,
          OPS.showText,
        ],
        argsArray: [
          stroke([0, 20, 40, 1, 120, 40]),
          [],
          fill([0, 0, 150, 60]),
          glyphs,
        ],
      },
      OPS,
      viewport,
      [text],
    );
    expect(result.rules).toEqual([
      { vertical: false, at: 160, start: 20, end: 120 },
    ]);
  });

  it("uses only complete rules within the intersection of all active rectangular clips", () => {
    const clip = (left: number, right: number) => [
      OPS.endPath,
      [
        new Float32Array([
          0,
          left,
          0,
          1,
          right,
          0,
          1,
          right,
          200,
          1,
          left,
          200,
          4,
        ]),
      ],
    ];
    const rule = stroke([0, 20, 40, 1, 120, 40]);
    const result = analyzePdfPaint(
      {
        fnArray: [
          OPS.clip,
          OPS.constructPath,
          OPS.save,
          OPS.eoClip,
          OPS.constructPath,
          OPS.clip,
          OPS.constructPath,
          OPS.constructPath,
          OPS.restore,
          OPS.constructPath,
          OPS.showText,
        ],
        argsArray: [
          [],
          clip(0, 300),
          [],
          [],
          clip(50, 100),
          [],
          clip(0, 300),
          rule,
          [],
          rule,
          glyphs,
        ],
      },
      OPS,
      viewport,
      [text],
    );
    expect(result.rules).toEqual([
      { vertical: false, at: 160, start: 20, end: 120 },
    ]);
  });

  it("does not rely on uncertain paint order when a stroke could cover extracted text", () => {
    const line = stroke([0, 25, 100, 1, 130, 100]);
    // Reordered extraction would otherwise associate the covered word with
    // the repeated string painted after the stroke.
    const later = { ...text, text: "later", x: 170 };
    expect(
      risk(
        [OPS.showText, OPS.constructPath, OPS.showText],
        [glyphs, line, [[{ unicode: "latercovered" }]]],
        [later, text],
      ),
    ).toBe(true);
  });

  it("drops oversized rule sets without suppressing later occlusion checks", () => {
    const paths = Array(2050).fill(stroke([0, 20, 30, 1, 180, 30]));
    const ops = {
      fnArray: [
        OPS.showText,
        ...Array<number>(paths.length).fill(OPS.constructPath),
      ],
      argsArray: [glyphs, ...paths],
    };
    expect(analyzePdfPaint(ops, OPS, viewport, [text])).toEqual({
      occluded: false,
      rules: [],
    });
    ops.argsArray[ops.argsArray.length - 1] = stroke([0, 20, 100, 1, 180, 100]);
    expect(analyzePdfPaint(ops, OPS, viewport, [text]).occluded).toBe(true);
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
