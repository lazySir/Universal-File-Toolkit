import type { PositionedText } from "./word-document";
import {
  filledRule,
  intersectClip,
  MAX_PDF_RULES,
  rectangleBounds,
  strokeBounds,
  strokeGeometry,
  type PdfRule,
} from "./pdf-rules";

type Matrix = readonly number[];
type Bounds = readonly [number, number, number, number];
type OperatorList = { fnArray: number[]; argsArray: unknown[][] };
type RulePaint = "ink" | "white" | "transparent" | "unknown";

const MAX_INTERSECTION_CHECKS = 1_000_000;

function numbers(value: unknown, length: number): number[] | undefined {
  if (
    (!Array.isArray(value) && !ArrayBuffer.isView(value)) ||
    value instanceof DataView
  )
    return undefined;
  if ((value as ArrayLike<number>).length !== length) return undefined;
  const result = Array.from(value as ArrayLike<number>);
  return result.every(Number.isFinite) ? result : undefined;
}

function multiply(a: Matrix, b: Matrix): number[] {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function transformBounds(bounds: number[], matrix: Matrix): Bounds {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [bounds[0], bounds[2]])
    for (const y of [bounds[1], bounds[3]]) {
      xs.push(matrix[0] * x + matrix[2] * y + matrix[4]);
      ys.push(matrix[1] * x + matrix[3] * y + matrix[5]);
    }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function matchingText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, "");
}

function glyphText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((glyph: unknown) =>
      glyph &&
      typeof glyph === "object" &&
      "unicode" in glyph &&
      typeof glyph.unicode === "string"
        ? glyph.unicode
        : "",
    )
    .join("");
}

/**
 * Paths and images painted over earlier text cannot be moved behind it.
 * PDF.js 6.5 constructPath includes its painting operation and local min/max box.
 * Bounds are deliberately conservative: complex shapes can cause a page fallback.
 */
export function analyzePdfPaint(
  operators: OperatorList | undefined,
  ops: Record<string, number>,
  viewportTransform: readonly number[],
  items: readonly PositionedText[],
): { occluded: boolean; rules: PdfRule[] } {
  const unsafe = { occluded: true, rules: [] };
  let rules: PdfRule[] = [];
  let candidates = 0;
  let ruleChecks = 0;
  let clip: Bounds | undefined;
  let pendingClip = false;
  const collect = (edge: PdfRule, bounds: Bounds) => {
    if (edge.end - edge.start < 6 || candidates > MAX_PDF_RULES) return;
    if (
      clip &&
      (bounds[0] < clip[0] ||
        bounds[1] < clip[1] ||
        bounds[2] > clip[2] ||
        bounds[3] > clip[3])
    )
      return;
    if (++candidates > MAX_PDF_RULES) rules = [];
    else rules.push(edge);
  };
  // A background can be painted over a grid before any text is drawn. Drop
  // covered centerlines without charging this work to the text safety budget.
  const discardCovered = (bounds: Bounds | undefined) => {
    if (!rules.length) return;
    if (!bounds || !bounds.every(Number.isFinite)) {
      rules = [];
      return;
    }
    ruleChecks += rules.length;
    if (ruleChecks > MAX_INTERSECTION_CHECKS) {
      candidates = MAX_PDF_RULES + 1;
      rules = [];
      return;
    }
    const [left, top, right, bottom] = intersectClip(clip, bounds);
    rules = rules.filter(({ vertical, at, start, end }) =>
      vertical
        ? at <= left || at >= right || start < top || end > bottom
        : at <= top || at >= bottom || start < left || end > right,
    );
  };
  if (!operators || !items.length) return { occluded: false, rules };
  const textOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);
  const events: { index: number; end: number }[] = [];
  const parts: string[] = [];
  let length = 0;
  operators.fnArray.forEach((operation, index) => {
    if (!textOps.has(operation)) return;
    const args = operators.argsArray[index] ?? [];
    const text = matchingText(
      glyphText(args[operation === ops.nextLineSetSpacingShowText ? 2 : 0]),
    );
    if (!text) return;
    events.push({ index, end: length + text.length });
    parts.push(text);
    length += text.length;
  });
  if (!events.length) return { occluded: false, rules };
  const source = parts.join("");
  let cursor = 0;
  let eventIndex = 0;
  let aligned = true;
  const textBounds = items
    // PDF.js inserts wide spaces between table cells. They have no painted
    // glyphs; a divider through that gap cannot cover any source letters.
    .flatMap((item) => {
      const text = matchingText(item.text);
      if (!text) return [];
      aligned &&= source.startsWith(text, cursor);
      while (eventIndex + 1 < events.length && events[eventIndex].end <= cursor)
        eventIndex++;
      cursor += text.length;
      return [
        {
          index: events[eventIndex].index,
          margin: Math.max(1, item.fontSize * 0.25),
          bounds: [
            item.x,
            item.y,
            item.x + item.width,
            item.y + item.height,
          ] as Bounds,
        },
      ];
    });
  // Partial matches can associate a covered word with a later duplicate. When
  // either stream differs, check every box against all paints after the first text.
  aligned &&= cursor === source.length;
  let matrix = numbers(viewportTransform, 6);
  let width: unknown = 1;
  let unknownClip = false,
    dashed = false,
    opaque = true,
    strokeColor: RulePaint = "ink",
    fillColor: RulePaint = "ink";
  const save = () => ({
    matrix,
    width,
    unknownClip,
    clip,
    dashed,
    opaque,
    strokeColor,
    fillColor,
  });
  const stack: ReturnType<typeof save>[] = [];
  const markers: boolean[] = [];
  let optionalDepth = 0;
  let comparisons = 0;
  const intersectsEarlierText = (
    bounds: Bounds | undefined,
    index: number,
    stroke = false,
  ) => {
    if (index <= events[0].index) return false;
    if (!bounds || !bounds.every(Number.isFinite)) return true;
    for (const text of textBounds) {
      if (aligned && text.index >= index) break;
      comparisons += 1;
      if (comparisons > MAX_INTERSECTION_CHECKS) return true;
      const box = text.bounds;
      const pad = stroke ? text.margin : 0;
      if (!Number.isFinite(pad) || !box.every(Number.isFinite)) return true;
      if (
        bounds[0] < box[2] + pad &&
        bounds[2] > box[0] - pad &&
        bounds[1] < box[3] + pad &&
        bounds[3] > box[1] - pad
      )
        return true;
    }
    return false;
  };
  const fillOps = new Set([
    ops.fill,
    ops.eoFill,
    ops.fillStroke,
    ops.eoFillStroke,
    ops.closeFillStroke,
    ops.closeEOFillStroke,
  ]);
  const strokeOps = new Set([
    ops.stroke,
    ops.closeStroke,
    ops.fillStroke,
    ops.eoFillStroke,
    ops.closeFillStroke,
    ops.closeEOFillStroke,
  ]);
  const imageOps = new Set([
    ops.paintImageXObject,
    ops.paintInlineImageXObject,
    ops.paintImageMaskXObject,
    ops.paintSolidColorImageMask,
  ]);
  const complexImageOps = new Set([
    ops.paintImageMaskXObjectGroup,
    ops.paintImageXObjectRepeat,
    ops.paintImageMaskXObjectRepeat,
    ops.paintInlineImageXObjectGroup,
  ]);
  for (let index = 0; index < operators.fnArray.length; index += 1) {
    const operation = operators.fnArray[index];
    const args = operators.argsArray[index] ?? [];
    if (
      operation === ops.save ||
      operation === ops.paintFormXObjectBegin ||
      operation === ops.beginGroup
    ) {
      stack.push(save());
      if (operation === ops.paintFormXObjectBegin) {
        unknownClip = true;
        if (args[0] != null) {
          const form = numbers(args[0], 6);
          matrix = matrix && form ? multiply(matrix, form) : undefined;
        }
      } else if (operation === ops.beginGroup) matrix = undefined;
    } else if (
      operation === ops.restore ||
      operation === ops.paintFormXObjectEnd ||
      operation === ops.endGroup
    ) {
      const saved = stack.pop();
      if (saved)
        ({
          matrix,
          width,
          unknownClip,
          clip,
          dashed,
          opaque,
          strokeColor,
          fillColor,
        } = saved);
      else matrix = undefined;
      pendingClip = false;
    } else if (operation === ops.transform) {
      const transform = numbers(args, 6);
      matrix = matrix && transform ? multiply(matrix, transform) : undefined;
    } else if (operation === ops.setLineWidth) width = args[0];
    else if (operation === ops.setDash)
      dashed = !Array.isArray(args[0]) || args[0].length > 0;
    else if (operation === ops.setGState) {
      if (!Array.isArray(args[0])) return unsafe;
      for (const state of args[0]) {
        if (!Array.isArray(state)) return unsafe;
        if (state[0] === "LW") width = state[1];
        else if (state[0] === "D")
          dashed = !Array.isArray(state[1]?.[0]) || state[1][0].length > 0;
        else if (state[0] === "CA") opaque = state[1] === 1;
      }
    } else if (operation === ops.clip || operation === ops.eoClip)
      pendingClip = true;
    else if (
      operation === ops.beginMarkedContent ||
      operation === ops.beginMarkedContentProps
    ) {
      const optional =
        operation === ops.beginMarkedContentProps && args[0] === "OC";
      markers.push(optional);
      if (optional) optionalDepth++;
    } else if (operation === ops.endMarkedContent) {
      if (markers.pop()) optionalDepth--;
    } else if (operation === ops.setStrokeRGBColor)
      strokeColor = rulePaint(args[0]);
    else if (operation === ops.setFillRGBColor) fillColor = rulePaint(args[0]);
    else if (operation === ops.setStrokeTransparent)
      strokeColor = "transparent";
    else if (operation === ops.setFillTransparent) fillColor = "transparent";
    else if (
      operation === ops.setStrokeColorN ||
      operation === ops.setStrokeColor
    )
      strokeColor = "unknown";
    else if (operation === ops.setFillColorN || operation === ops.setFillColor)
      fillColor = "unknown";
    else if (operation === ops.constructPath) {
      const paint = args[0] as number;
      if (pendingClip) {
        const rect = rectangleBounds(args[1], matrix);
        if (rect) clip = intersectClip(clip, rect);
        else unknownClip = true;
        pendingClip = false;
      }
      // Visibility checks include every paint, even those we cannot use as grid evidence.
      const canCollect =
        !unknownClip && !optionalDepth && candidates <= MAX_PDF_RULES;
      if (fillOps.has(paint)) {
        const bounds = numbers(args[2], 4);
        const area =
          matrix && bounds ? transformBounds(bounds, matrix) : undefined;
        if (intersectsEarlierText(area, index)) return unsafe;
        const rect = rectangleBounds(args[1], matrix);
        const edge =
          rect &&
          fillColor === "ink" &&
          !strokeOps.has(paint) &&
          filledRule(rect);
        if (edge && canCollect) collect(edge, rect);
        else if (!edge && fillColor !== "transparent") discardCovered(area);
      }
      if (strokeOps.has(paint)) {
        const path = strokeGeometry(args[1], matrix, width);
        if (!path) {
          if (intersectsEarlierText(undefined, index)) return unsafe;
          continue;
        }
        for (const edge of path.edges) {
          const bounds = strokeBounds(edge, path.thickness);
          if (intersectsEarlierText(bounds, index, true)) return unsafe;
          if (strokeColor === "white" && opaque && !dashed)
            discardCovered(bounds);
          if (
            canCollect &&
            !dashed &&
            opaque &&
            strokeColor === "ink" &&
            path.thickness <= 2
          )
            collect(edge, bounds);
        }
      }
    } else if (imageOps.has(operation)) {
      const area = matrix ? transformBounds([0, 0, 1, 1], matrix) : undefined;
      if (intersectsEarlierText(area, index)) return unsafe;
      discardCovered(area);
    } else if (
      complexImageOps.has(operation) ||
      operation === ops.shadingFill ||
      fillOps.has(operation) ||
      strokeOps.has(operation)
    ) {
      // These paints have no standalone bounds in the operator-list contract.
      if (intersectsEarlierText(undefined, index)) return unsafe;
      discardCovered(undefined);
    }
  }
  return { occluded: false, rules };
}

/** Boolean-only entry point for consumers that do not need grid geometry. */
export function hasTextOcclusionRisk(
  operators: OperatorList | undefined,
  ops: Record<string, number>,
  viewportTransform: Matrix,
  items: readonly PositionedText[],
): boolean {
  return analyzePdfPaint(operators, ops, viewportTransform, items).occluded;
}

function rulePaint(color: unknown): RulePaint {
  if (typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color))
    return "unknown";
  return color.toLowerCase() === "#ffffff" ? "white" : "ink";
}
