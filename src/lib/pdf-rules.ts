/** One straight edge in displayed page points. */
export interface PdfRule {
  vertical: boolean;
  at: number;
  start: number;
  end: number;
}

type Matrix = readonly number[];
type Bounds = readonly [number, number, number, number];
export const MAX_PDF_RULES = 2048;

export function intersectClip(a: Bounds | undefined, b: Bounds): Bounds {
  return a
    ? [
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
        Math.min(a[2], b[2]),
        Math.min(a[3], b[3]),
      ]
    : b;
}

function aligned(m: Matrix) {
  return (
    m.length === 6 &&
    m.every(Number.isFinite) &&
    ((m[1] === 0 && m[2] === 0 && m[0] !== 0 && m[3] !== 0) ||
      (m[0] === 0 && m[3] === 0 && m[1] !== 0 && m[2] !== 0))
  );
}

function commands(paths: unknown) {
  if (!Array.isArray(paths) || paths.length !== 1) return;
  const data: unknown = paths[0];
  if (
    Array.isArray(data) ||
    (ArrayBuffer.isView(data) && !(data instanceof DataView))
  )
    return data as ArrayLike<number>;
}

/** Only a single closed DrawOPS M/L/L/L/Z rectangle can prove a safe clip. */
export function rectangleBounds(
  paths: unknown,
  matrix: Matrix | undefined,
): Bounds | undefined {
  const path = commands(paths);
  if (
    !matrix ||
    !aligned(matrix) ||
    !path ||
    path.length !== 13 ||
    path[0] !== 0 ||
    path[3] !== 1 ||
    path[6] !== 1 ||
    path[9] !== 1 ||
    path[12] !== 4
  )
    return;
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
  if (
    ![x0, y0, x1, y1, x2, y2, x3, y3].every(Number.isFinite) ||
    x0 === x2 ||
    y0 === y2 ||
    !(
      (x0 === x3 && x1 === x2 && y0 === y1 && y2 === y3) ||
      (x0 === x1 && x2 === x3 && y0 === y3 && y1 === y2)
    )
  )
    return;
  const [a, b, c, d, e, f] = matrix;
  const left = a * x0 + c * y0 + e,
    right = a * x2 + c * y2 + e;
  const top = b * x0 + d * y0 + f,
    bottom = b * x2 + d * y2 + f;
  if (![left, right, top, bottom].every(Number.isFinite)) return;
  return [
    Math.min(left, right),
    Math.min(top, bottom),
    Math.max(left, right),
    Math.max(top, bottom),
  ];
}

/** Word often paints each grid segment as a thin filled rectangle. */
export function filledRule(rect: Bounds): PdfRule | undefined {
  const [left, top, right, bottom] = rect;
  if (right - left <= 2 && bottom - top >= 6)
    return { vertical: true, at: (left + right) / 2, start: top, end: bottom };
  if (bottom - top <= 2 && right - left >= 6)
    return { vertical: false, at: (top + bottom) / 2, start: left, end: right };
}

/** Prove the *entire* stroke consists of independent lines or one rectangle.
 * Joins at arbitrary angles, curves and implicit closing diagonals are unsafe. */
export function strokeGeometry(
  paths: unknown,
  matrix: Matrix | undefined,
  width: unknown,
) {
  if (
    !matrix ||
    !aligned(matrix) ||
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    width < 0
  )
    return;
  const [a, b, c, d, e, f] = matrix;
  // Maximal displayed width on either axis, including square caps, right-angle
  // joins and the renderer's minimum pixel width for hairlines.
  const thickness = Math.max(
    1,
    width * Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d)),
  );
  if (!Number.isFinite(thickness)) return;
  const rect = rectangleBounds(paths, matrix);
  if (rect) {
    const [left, top, right, bottom] = rect;
    return {
      thickness,
      edges: [
        { vertical: false, at: top, start: left, end: right },
        { vertical: false, at: bottom, start: left, end: right },
        { vertical: true, at: left, start: top, end: bottom },
        { vertical: true, at: right, start: top, end: bottom },
      ],
    };
  }
  const path = commands(paths);
  if (!path || path.length > 12288) return;
  const edges: PdfRule[] = [];
  let start: [number, number] | undefined;
  for (let i = 0; i < path.length; i += 3) {
    const op = path[i],
      x = path[i + 1],
      y = path[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const px = a * x + c * y + e,
      py = b * x + d * y + f;
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    if (op === 0) {
      start = [px, py];
    } else if (op === 1 && start) {
      const [sx, sy] = start;
      if ((sx === px) === (sy === py)) return;
      edges.push(
        sx === px
          ? {
              vertical: true,
              at: px,
              start: Math.min(sy, py),
              end: Math.max(sy, py),
            }
          : {
              vertical: false,
              at: py,
              start: Math.min(sx, px),
              end: Math.max(sx, px),
            },
      );
      start = undefined;
    } else return;
  }
  if (edges.length && !start) return { thickness, edges };
}

export function strokeBounds(edge: PdfRule, thickness: number): Bounds {
  const { vertical, at, start, end } = edge;
  const pad = thickness / 2;
  return vertical
    ? [at - pad, start - pad, at + pad, end + pad]
    : [start - pad, at - pad, end + pad, at + pad];
}
