import type { PositionedText } from "./word-document";

type OperatorList = { fnArray: number[]; argsArray: unknown[][] };
type Bounds = readonly [number, number, number, number];
type PageGeometry = {
  transform: readonly number[];
  width: number;
  height: number;
};
export type PdfVisibilityFont = {
  isType3Font: boolean;
  missingFile: boolean;
  isInvalidPDFjsFont: boolean;
};

function numbers(value: unknown, length: number): number[] | undefined {
  if (
    (!Array.isArray(value) && !ArrayBuffer.isView(value)) ||
    value instanceof DataView
  )
    return undefined;
  const array = value as ArrayLike<number>;
  if (array.length !== length) return undefined;
  const result = Array.from(array);
  return result.every(Number.isFinite) ? result : undefined;
}

function multiply(
  a: number[] | undefined,
  value: unknown,
): number[] | undefined {
  const b = numbers(value, 6);
  if (!a || !b) return undefined;
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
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

function unpaintedWhitespace(
  value: unknown,
  font: PdfVisibilityFont | undefined,
): boolean {
  if (
    !font ||
    font.isType3Font !== false ||
    font.missingFile !== false ||
    font.isInvalidPDFjsFont !== false ||
    !Array.isArray(value) ||
    value.length === 0
  )
    return false;
  // PDF.js skips absent glyphs in a valid, embedded, non-Type3 font. Unicode
  // whitespace alone is insufficient: a custom space can have visible ink.
  return value.every(
    (glyph: unknown) =>
      (typeof glyph === "number" && Number.isFinite(glyph)) ||
      Boolean(
        glyph &&
        typeof glyph === "object" &&
        "unicode" in glyph &&
        typeof glyph.unicode === "string" &&
        !matchingText(glyph.unicode) &&
        "isInFont" in glyph &&
        glyph.isInFont === false,
      ),
  );
}

function paddedItemBounds(item: PositionedText): Bounds | undefined {
  if (
    ![item.x, item.y, item.width, item.height, item.fontSize].every(
      Number.isFinite,
    ) ||
    item.width <= 0 ||
    item.height <= 0 ||
    item.fontSize <= 0 ||
    (item.angle !== undefined && item.angle !== 0)
  )
    return undefined;
  // Font bounds can omit side bearings and italic overhang. The extra ink
  // margin is explicit; it is never a tolerance on the clipping rectangle.
  const margin = Math.max(1, item.fontSize * 0.25);
  const bounds: Bounds = [
    item.x - margin,
    item.y - margin,
    item.x + item.width + margin,
    item.y + item.height + margin,
  ];
  return bounds.every(Number.isFinite) ? bounds : undefined;
}

function union(a: Bounds | undefined, b: Bounds): Bounds {
  return a
    ? [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[2], b[2]),
        Math.max(a[3], b[3]),
      ]
    : b;
}

/** A global envelope can prove a rectangle safe without text alignment. */
function paddedTextBounds(
  items: readonly PositionedText[] | undefined,
): Bounds | undefined {
  if (!items?.length) return undefined;
  let bounds: Bounds | undefined;
  for (const item of items) {
    if (!matchingText(item.text)) continue;
    const itemBounds = paddedItemBounds(item);
    if (!itemBounds) return undefined;
    bounds = union(bounds, itemBounds);
  }
  return bounds;
}

/** Match complete streams before using source offsets to associate text runs. */
function operationTextBounds(
  operators: OperatorList,
  ops: Record<string, number>,
  textOps: ReadonlySet<number>,
  items: readonly PositionedText[] | undefined,
): Map<number, Bounds> | undefined {
  if (!items?.length) return undefined;
  const events: { index: number; start: number; end: number }[] = [];
  const source: string[] = [];
  let offset = 0;
  operators.fnArray.forEach((operation, index) => {
    if (!textOps.has(operation)) return;
    const args = operators.argsArray[index] ?? [];
    const text = matchingText(
      glyphText(args[operation === ops.nextLineSetSpacingShowText ? 2 : 0]),
    );
    if (!text) return;
    events.push({ index, start: offset, end: offset + text.length });
    source.push(text);
    offset += text.length;
  });
  if (!events.length) return undefined;
  const spans: { start: number; end: number; bounds: Bounds | undefined }[] =
    [];
  const extracted: string[] = [];
  offset = 0;
  for (const item of items) {
    const text = matchingText(item.text);
    if (!text) continue;
    spans.push({
      start: offset,
      end: offset + text.length,
      bounds: paddedItemBounds(item),
    });
    extracted.push(text);
    offset += text.length;
  }
  // Searching past an unmatched run could attach a repeated string to a later
  // visible cell and expose text hidden in an earlier clip. Never skip a run.
  if (source.join("") !== extracted.join("")) return undefined;
  const result = new Map<number, Bounds>();
  let spanIndex = 0;
  for (const event of events) {
    let bounds: Bounds | undefined;
    let valid = true;
    // Both streams partition the same offsets. Advancing these pointers visits
    // each overlapping span once, including combined or split PDF.js text runs.
    while (spanIndex < spans.length && spans[spanIndex].start < event.end) {
      const span = spans[spanIndex];
      if (span.bounds) bounds = union(bounds, span.bounds);
      else valid = false;
      if (span.end > event.end) break;
      spanIndex++;
    }
    if (valid && bounds) result.set(event.index, bounds);
  }
  return result;
}

function rectangleBounds(
  paths: unknown,
  matrix: number[] | undefined,
  page: PageGeometry | undefined,
): Bounds | undefined {
  if (
    !Array.isArray(paths) ||
    paths.length !== 1 ||
    !matrix ||
    !page ||
    !matrix.every(Number.isFinite)
  )
    return undefined;
  // PDF.js 6.5 packs DrawOPS as M x y L x y L x y L x y Z.
  // Reject curves, extra subpaths and open polygons, even with a page-sized bbox.
  const path = numbers(paths[0], 13);
  if (
    !path ||
    path[0] !== 0 ||
    path[3] !== 1 ||
    path[6] !== 1 ||
    path[9] !== 1 ||
    path[12] !== 4
  )
    return undefined;
  const [x0, y0, x1, y1, x2, y2, x3, y3] = [
    path[1],
    path[2],
    path[4],
    path[5],
    path[7],
    path[8],
    path[10],
    path[11],
  ];
  const rectangle =
    (x0 === x3 &&
      x1 === x2 &&
      y0 === y1 &&
      y2 === y3 &&
      x0 !== x1 &&
      y0 !== y2) ||
    (x0 === x1 &&
      x2 === x3 &&
      y0 === y3 &&
      y1 === y2 &&
      x0 !== x2 &&
      y0 !== y1);
  const aligned =
    (matrix[1] === 0 &&
      matrix[2] === 0 &&
      matrix[0] !== 0 &&
      matrix[3] !== 0) ||
    (matrix[0] === 0 && matrix[3] === 0 && matrix[1] !== 0 && matrix[2] !== 0);
  if (!rectangle || !aligned) return undefined;
  const xs = [
    matrix[0] * x0 + matrix[2] * y0 + matrix[4],
    matrix[0] * x2 + matrix[2] * y2 + matrix[4],
  ];
  const ys = [
    matrix[1] * x0 + matrix[3] * y0 + matrix[5],
    matrix[1] * x2 + matrix[3] * y2 + matrix[5],
  ];
  if (
    ![...xs, ...ys].every(Number.isFinite) ||
    ![page.width, page.height].every((n) => Number.isFinite(n) && n > 0)
  )
    return undefined;
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function contains(bounds: Bounds, text: Bounds | undefined): boolean {
  // Word exports often round page-wide Float32 paths slightly inside the paper
  // edge. Accept only exact containment of every expanded text box, with no
  // epsilon, rather than widening that path and potentially revealing glyphs.
  return Boolean(
    text &&
    bounds[0] < text[0] &&
    bounds[1] < text[1] &&
    bounds[2] > text[2] &&
    bounds[3] > text[3],
  );
}

function containsPage(bounds: Bounds, page: PageGeometry | undefined): boolean {
  return Boolean(
    page &&
    bounds[0] <= 0 &&
    bounds[1] <= 0 &&
    bounds[2] >= page.width &&
    bounds[3] >= page.height,
  );
}

function intersect(a: Bounds | undefined, b: Bounds): Bounds {
  return a
    ? [
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
        Math.min(a[2], b[2]),
        Math.min(a[3], b[3]),
      ]
    : b;
}

/**
 * Extracted strings do not carry path clips, Form bounds or layer visibility.
 * Keep their original raster when those constraints cannot be represented in
 * editable Word. State is scoped so a finished graphic does not disable later
 * ordinary text. Optional-content nesting is independent of graphics state.
 */
export function hasUnsupportedTextVisibility(
  operators: OperatorList | undefined,
  ops: Record<string, number>,
  page?: PageGeometry,
  items?: readonly PositionedText[],
  fonts?: Readonly<Record<string, PdfVisibilityFont>>,
): boolean {
  if (!operators) return false;
  const textBounds = paddedTextBounds(items);
  const textOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);
  const eventBounds = operationTextBounds(operators, ops, textOps, items);
  let unknownClip = false;
  let rectangleClip: Bounds | undefined;
  let pendingClip = false;
  let matrix = numbers(page?.transform, 6);
  let fontName: string | undefined;
  const graphicsStack: {
    unknownClip: boolean;
    rectangleClip: Bounds | undefined;
    matrix: number[] | undefined;
    fontName: string | undefined;
  }[] = [];
  const markedContentStack: boolean[] = [];
  let optionalContentDepth = 0;
  for (let index = 0; index < operators.fnArray.length; index++) {
    const operation = operators.fnArray[index];
    const args = operators.argsArray[index] ?? [];
    if (operation === ops.beginAnnotation) {
      // Annotation appearance streams have their own transforms, clipping and
      // paints, and may cover text that getTextContent still returns.
      return true;
    }
    if (textOps.has(operation)) {
      if (unknownClip || pendingClip || optionalContentDepth > 0) return true;
      if (
        rectangleClip &&
        !containsPage(rectangleClip, page) &&
        !contains(rectangleClip, textBounds) &&
        !contains(rectangleClip, eventBounds?.get(index)) &&
        !(
          eventBounds &&
          unpaintedWhitespace(
            args[operation === ops.nextLineSetSpacingShowText ? 2 : 0],
            fontName ? fonts?.[fontName] : undefined,
          )
        )
      )
        return true;
    }
    if (operation === ops.save) {
      graphicsStack.push({ unknownClip, rectangleClip, matrix, fontName });
    } else if (
      operation === ops.restore ||
      operation === ops.paintFormXObjectEnd ||
      operation === ops.endGroup
    ) {
      const saved = graphicsStack.pop();
      if (saved) {
        ({ unknownClip, rectangleClip, matrix, fontName } = saved);
        pendingClip = false;
      }
    } else if (operation === ops.paintFormXObjectBegin) {
      graphicsStack.push({ unknownClip, rectangleClip, matrix, fontName });
      if (args[0] != null) matrix = multiply(matrix, args[0]);
      unknownClip ||= args[1] != null;
    } else if (operation === ops.beginGroup) {
      graphicsStack.push({ unknownClip, rectangleClip, matrix, fontName });
      // A group can clip and composite on a separate drawing surface.
      unknownClip = true;
      matrix = undefined;
    } else if (operation === ops.transform) {
      matrix = multiply(matrix, args);
    } else if (operation === ops.setFont) {
      fontName = typeof args[0] === "string" ? args[0] : undefined;
    } else if (operation === ops.setGState) {
      if (!Array.isArray(args[0])) fontName = undefined;
      else
        for (const entry of args[0]) {
          if (Array.isArray(entry) && entry[0] === "Font") {
            const font = entry[1];
            fontName =
              Array.isArray(font) && typeof font[0] === "string"
                ? font[0]
                : undefined;
          }
        }
    } else if (operation === ops.clip || operation === ops.eoClip) {
      pendingClip = true;
    } else if (operation === ops.constructPath && pendingClip) {
      // Rectangles intersect in viewport coordinates at the time of clipping.
      // Curves, holes and unproven paths keep independent uncertainty.
      const rectangle = rectangleBounds(args[1], matrix, page);
      if (rectangle) rectangleClip = intersect(rectangleClip, rectangle);
      else unknownClip = true;
      pendingClip = false;
    } else if (
      operation === ops.beginMarkedContent ||
      operation === ops.beginMarkedContentProps
    ) {
      const optional =
        operation === ops.beginMarkedContentProps && args[0] === "OC";
      markedContentStack.push(optional);
      if (optional) optionalContentDepth++;
    } else if (operation === ops.endMarkedContent) {
      if (markedContentStack.pop()) optionalContentDepth--;
    }
  }
  return false;
}
