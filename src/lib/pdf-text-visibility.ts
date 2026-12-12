type OperatorList = { fnArray: number[]; argsArray: unknown[][] };
type PageGeometry = {
  transform: readonly number[];
  width: number;
  height: number;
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

function isFullPageRectangle(
  paths: unknown,
  matrix: number[] | undefined,
  page: PageGeometry | undefined,
): boolean {
  if (
    !Array.isArray(paths) ||
    paths.length !== 1 ||
    !matrix ||
    !page ||
    !matrix.every(Number.isFinite)
  )
    return false;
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
    return false;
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
  if (!rectangle || !aligned) return false;
  const xs = [
    matrix[0] * x0 + matrix[2] * y0 + matrix[4],
    matrix[0] * x2 + matrix[2] * y2 + matrix[4],
  ];
  const ys = [
    matrix[1] * x0 + matrix[3] * y0 + matrix[5],
    matrix[1] * x2 + matrix[3] * y2 + matrix[5],
  ];
  return (
    [...xs, ...ys].every(Number.isFinite) &&
    [page.width, page.height].every((n) => Number.isFinite(n) && n > 0) &&
    Math.min(...xs) <= 0 &&
    Math.min(...ys) <= 0 &&
    Math.max(...xs) >= page.width &&
    Math.max(...ys) >= page.height
  );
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
): boolean {
  if (!operators) return false;
  const textOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);
  let clipped = false;
  let pendingClip = false;
  let matrix = numbers(page?.transform, 6);
  const graphicsStack: { clipped: boolean; matrix: number[] | undefined }[] =
    [];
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
    if (
      textOps.has(operation) &&
      (clipped || pendingClip || optionalContentDepth > 0)
    )
      return true;
    if (operation === ops.save) {
      graphicsStack.push({ clipped, matrix });
    } else if (
      operation === ops.restore ||
      operation === ops.paintFormXObjectEnd ||
      operation === ops.endGroup
    ) {
      const saved = graphicsStack.pop();
      if (saved) {
        ({ clipped, matrix } = saved);
        pendingClip = false;
      }
    } else if (operation === ops.paintFormXObjectBegin) {
      graphicsStack.push({ clipped, matrix });
      if (args[0] != null) matrix = multiply(matrix, args[0]);
      clipped ||= args[1] != null;
    } else if (operation === ops.beginGroup) {
      graphicsStack.push({ clipped, matrix });
      // A group can clip and composite on a separate drawing surface.
      clipped = true;
      matrix = undefined;
    } else if (operation === ops.transform) {
      matrix = multiply(matrix, args);
    } else if (operation === ops.clip || operation === ops.eoClip) {
      pendingClip = true;
    } else if (operation === ops.constructPath && pendingClip) {
      // A single rectangle covering the whole displayed page cannot crop its
      // text. Smaller, complex and unproven paths keep the original raster.
      clipped ||= !isFullPageRectangle(args[1], matrix, page);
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
