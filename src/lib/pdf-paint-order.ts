import type { PositionedText } from "./word-document";

type Matrix = readonly number[];
type Bounds = readonly [number, number, number, number];
type OperatorList = { fnArray: number[]; argsArray: unknown[][] };

const MAX_INTERSECTION_CHECKS = 1_000_000;
const MAX_ALIGNMENT_SEARCH = 10_000_000;

function numbers(value: unknown, length: number): number[] | undefined {
  if (
    (!Array.isArray(value) && !ArrayBuffer.isView(value)) ||
    value instanceof DataView
  )
    return undefined;
  const result = Array.from(value as ArrayLike<number>);
  return result.length === length && result.every(Number.isFinite)
    ? result
    : undefined;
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
export function hasTextOcclusionRisk(
  operators: OperatorList | undefined,
  ops: Record<string, number>,
  viewportTransform: readonly number[],
  items: readonly PositionedText[],
): boolean {
  if (!operators || !items.length) return false;
  const textOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);
  const events: { index: number; start: number; end: number }[] = [];
  const parts: string[] = [];
  let length = 0;
  operators.fnArray.forEach((operation, index) => {
    if (!textOps.has(operation)) return;
    const args = operators.argsArray[index] ?? [];
    const text = matchingText(
      glyphText(args[operation === ops.nextLineSetSpacingShowText ? 2 : 0]),
    );
    if (!text) return;
    events.push({ index, start: length, end: length + text.length });
    parts.push(text);
    length += text.length;
  });
  if (!events.length) return false;
  const source = parts.join("");
  let cursor = 0;
  let eventIndex = 0;
  let alignmentWork = 0;
  let uncertainAlignment = false;
  const textBounds = items
    // PDF.js inserts wide spaces between table cells. They have no painted
    // glyphs; a divider through that gap cannot cover any source letters.
    .filter((item) => matchingText(item.text).length > 0)
    .map((item) => {
      const text = matchingText(item.text);
      let start = -1;
      if (text && !uncertainAlignment) {
        if (source.startsWith(text, cursor)) start = cursor;
        else {
          alignmentWork += source.length - cursor;
          if (alignmentWork > MAX_ALIGNMENT_SEARCH) uncertainAlignment = true;
          else start = source.indexOf(text, cursor);
        }
      }
      if (start >= 0) {
        cursor = start + text.length;
        while (
          eventIndex + 1 < events.length &&
          events[eventIndex].end <= start
        )
          eventIndex += 1;
      }
      return {
        // Unmatched text is treated as already painted; guessing later could
        // expose covered content when PDF.js normalized or combined glyphs.
        index: start >= 0 ? events[eventIndex].index : events[0].index,
        bounds: [
          item.x,
          item.y,
          item.x + item.width,
          item.y + item.height,
        ] as Bounds,
      };
    })
    .sort((a, b) => a.index - b.index);
  let matrix = numbers(viewportTransform, 6);
  const stack: (number[] | undefined)[] = [];
  let comparisons = 0;
  const intersectsEarlierText = (bounds: Bounds | undefined, index: number) => {
    if (index <= events[0].index) return false;
    if (!bounds || !bounds.every(Number.isFinite)) return true;
    for (const text of textBounds) {
      if (text.index >= index) break;
      comparisons += 1;
      if (comparisons > MAX_INTERSECTION_CHECKS) return true;
      const box = text.bounds;
      if (
        bounds[0] < box[2] &&
        bounds[2] > box[0] &&
        bounds[1] < box[3] &&
        bounds[3] > box[1]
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
  const strokeOps = new Set([ops.stroke, ops.closeStroke]);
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
    if (operation === ops.save || operation === ops.paintFormXObjectBegin) {
      stack.push(matrix);
      if (operation === ops.paintFormXObjectBegin && args[0]) {
        const form = numbers(args[0], 6);
        matrix = matrix && form ? multiply(matrix, form) : undefined;
      }
    } else if (
      operation === ops.restore ||
      operation === ops.paintFormXObjectEnd
    ) {
      matrix = stack.pop();
    } else if (operation === ops.transform) {
      const transform = numbers(args, 6);
      matrix = matrix && transform ? multiply(matrix, transform) : undefined;
    } else if (operation === ops.beginGroup) {
      stack.push(matrix);
      // Transparency groups may render to a separate transformed surface.
      // Their bounds are not assumed to be in the current coordinate system.
      matrix = undefined;
    } else if (operation === ops.endGroup) {
      matrix = stack.pop();
    } else if (
      operation === ops.constructPath &&
      strokeOps.has(args[0] as number)
    ) {
      // Path min/max excludes stroke width, caps and joins. Even a zero-height
      // line can hide a whole word, so retain uncertainty after earlier text.
      if (intersectsEarlierText(undefined, index)) return true;
    } else if (
      operation === ops.constructPath &&
      fillOps.has(args[0] as number)
    ) {
      const bounds = numbers(args[2], 4);
      if (
        intersectsEarlierText(
          matrix && bounds ? transformBounds(bounds, matrix) : undefined,
          index,
        )
      )
        return true;
    } else if (imageOps.has(operation)) {
      if (
        intersectsEarlierText(
          matrix ? transformBounds([0, 0, 1, 1], matrix) : undefined,
          index,
        )
      )
        return true;
    } else if (
      complexImageOps.has(operation) ||
      operation === ops.shadingFill ||
      fillOps.has(operation) ||
      strokeOps.has(operation)
    ) {
      // These paints have no standalone bounds in the operator-list contract.
      if (intersectsEarlierText(undefined, index)) return true;
    }
  }
  return false;
}
