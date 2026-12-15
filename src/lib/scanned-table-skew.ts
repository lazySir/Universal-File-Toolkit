import type { OcrBox } from "./ocr";

type Raster = Pick<ImageData, "width" | "height" | "data">;
type Edge = { from: number; to: number };
type Point = { along: number; at: number; size: number };
const STEP = 4;
const MAX_POINTS = 32_000;
const MAX_LINES = 226;
const DEGREE = Math.PI / 180;

// Follow the centers of narrow dark runs in successive slices. A crossing
// interrupts a run, so allow a short absence here and check every crossing
// against the source once the geometry is known.
function traces(image: Raster, vertical: boolean, check: () => void) {
  const { width, height, data } = image;
  const length = vertical ? height : width;
  const extent = vertical ? width : height;
  const stride = vertical ? 4 : width * 4;
  const minimum = Math.max(128, length / 5);
  const lines: Point[][] = [];
  let count = 0;
  let active: Point[][] = [];
  for (let along = 1; along < length; along += STEP) {
    check();
    const next: Point[][] = [];
    const available = new Map<number, Point[]>();
    for (const line of active) {
      const last = line[line.length - 1];
      if (along - last.along > 16) {
        if (line.length * STEP >= minimum) lines.push(line);
        continue;
      }
      next.push(line);
      available.set(last.at, line);
    }
    if (lines.length > MAX_LINES) return;
    let start = 0;
    let i = (vertical ? along * width : along) * 4;
    for (let j = 0; j < extent; j++, i += stride) {
      if (
        data[i + 3] === 255 &&
        Math.max(data[i], data[i + 1], data[i + 2]) <= 140
      )
        continue;
      const size = j - start;
      if (start && size >= 2 && size <= 8) {
        if (++count > MAX_POINTS) return;
        const at = (start + j) / 2;
        let line: Point[] | undefined;
        for (const delta of [0, -0.5, 0.5, -1, 1]) {
          line = available.get(at + delta);
          if (line) {
            available.delete(at + delta);
            break;
          }
        }
        if (!line) {
          line = [];
          next.push(line);
        }
        line.push({ along: along + 0.5, at, size });
      }
      start = j + 1;
    }
    active = next;
  }
  for (const line of active)
    if (line.length * STEP >= minimum) lines.push(line);
  if (lines.length < 3 || lines.length > (vertical ? 25 : 201)) return;
  return lines;
}

// Fit a common slope using centered coordinates so that a long stroke
// contributes more evidence than a short one, independent of its position.
function fit(trace: Point[], vertical: boolean) {
  // The two outer corners can end on a partial pixel. Check their cores
  // separately, without letting a clipped endpoint bias the line fit.
  const points = trace.slice(1, -1);
  let along = 0,
    at = 0,
    size = 0;
  for (const p of points) {
    along += p.along;
    at += p.at;
    size += p.size;
  }
  along /= points.length;
  at /= points.length;
  size /= points.length;
  let sum = 0,
    weight = 0;
  for (const p of points) {
    sum += (p.along - along) * (p.at - at);
    weight += (p.along - along) ** 2;
  }
  return { points, along, at, size, weight, sum: vertical ? -sum : sum };
}

export function skewedGrid(image: Raster, check: () => void) {
  if (Math.min(image.width, image.height) < 140) return;
  const horizontal = traces(image, false, check);
  if (!horizontal) return;
  const vertical = traces(image, true, check);
  if (!vertical || (vertical.length - 1) * (horizontal.length - 1) > 1024)
    return;
  const rows = horizontal.map((line) => fit(line, false));
  const columns = vertical.map((line) => fit(line, true));
  const lines = [...rows, ...columns];
  const slope =
    lines.reduce((n, l) => n + l.sum, 0) /
    lines.reduce((n, l) => n + l.weight, 0);
  const angle = Math.atan(slope);
  if (Math.abs(angle) < 0.4 * DEGREE || Math.abs(angle) > 2 * DEGREE) return;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const cx = image.width / 2,
    cy = image.height / 2;
  function axis(group: typeof rows, vertical: boolean) {
    const edges: Edge[] = [];
    const crossings: number[] = [];
    for (const line of group) {
      check();
      const { points, along, at, size } = line;
      if (Math.abs(line.sum / line.weight - slope) > 0.16 * DEGREE) return;
      const direction = vertical ? -slope : slope;
      for (const p of points) {
        const offset = Math.abs(p.at - at - direction * (p.along - along));
        if (offset <= 0.9 && Math.abs(p.size - size) <= 1.1) continue;
        // A slice can clip the perpendicular stroke. Only allow a wider
        // sample right at a verified crossing, never a hole in the rule.
        if (offset > 1.6 || p.size <= size || p.size > size + 2.2) return;
        crossings.push(
          vertical
            ? cy + cos * (p.along - cy) - sin * (p.at - cx)
            : cx + cos * (p.along - cx) + sin * (p.at - cy),
        );
      }
      const center = vertical
        ? cx + cos * (at - cx) + sin * (along - cy)
        : cy + cos * (at - cy) - sin * (along - cx);
      const from = Math.round(center - size / 2);
      const to = from + Math.round(size);
      // One trace may restart past a junction. The pixel pass still
      // requires uninterrupted ink between the two outermost crossings.
      if (!edges.some((e) => e.from === from && e.to === to))
        edges.push({ from, to });
    }
    if (edges.length < 3) return;
    return { edges: edges.sort((a, b) => a.from - b.from), crossings };
  }
  const verticalAxis = axis(columns, true),
    horizontalAxis = axis(rows, false);
  if (!verticalAxis || !horizontalAxis) return;
  const x = verticalAxis.edges,
    y = horizontalAxis.edges;
  const outside = (positions: number[], edges: Edge[]) =>
    positions.some((n) => !edges.some((e) => n >= e.from - 1 && n <= e.to + 1));
  if (
    outside(verticalAxis.crossings, y) ||
    outside(horizontalAxis.crossings, x)
  )
    return;
  const left = x[0].from,
    right = x[x.length - 1].to,
    top = y[0].from,
    bottom = y[y.length - 1].to;
  if (left < 0 || top < 0 || right > image.width || bottom > image.height)
    return;
  const dx = Math.max(Math.abs(left - cx), Math.abs(right - cx));
  const dy = Math.max(Math.abs(top - cy), Math.abs(bottom - cy));
  const extraY = Math.ceil(Math.abs(sin) * dx + (1 - cos) * dy);
  const extraX = Math.ceil(Math.abs(sin) * dy + (1 - cos) * dx);
  const bounds = {
    left: left - extraX,
    top: top - extraY,
    width: right - left + 2 * extraX,
    height: bottom - top + 2 * extraY,
  };
  if (
    bounds.left < 3 ||
    bounds.top < 3 ||
    right + extraX + 3 > image.width ||
    bottom + extraY + 3 > image.height
  )
    return;
  return {
    xs: x.map((e) => ({ ...e, start: top, end: bottom })),
    ys: y.map((e) => ({ ...e, start: left, end: right })),
    skew: { cos, sin, cx, cy, bounds },
  };
}

type Grid = NonNullable<ReturnType<typeof skewedGrid>>;

// 2 = dark core required, 1 = actual stroke or its one-pixel antialiased
// fringe, 0 = cell interior. A separate blank strip is checked by the caller.
function mask(edges: Edge[], start: number, size: number) {
  const values = new Uint8Array(size + 4);
  for (const { from, to } of edges) {
    const edge = from - start + 2;
    const end = to - start + 2;
    values.fill(1, edge - 1, end + 1);
    values.fill(
      2,
      Math.floor((edge + end - 1) / 2),
      Math.ceil((edge + end + 1) / 2),
    );
  }
  return values;
}

/** Resample only the table, once. Verify unbroken dark cores, including
 * crossings, and blank exterior margins before discarding any rule pixels. */
export function copySkewedCells(
  image: Raster,
  grid: Grid,
  pixels: Uint8ClampedArray,
  check: () => void,
) {
  const {
    xs,
    ys,
    skew: { cx, cy, cos, sin },
  } = grid;
  const { start: left, end: right } = ys[0],
    { start: top, end: bottom } = xs[0];
  const width = right - left,
    height = bottom - top;
  const mx = mask(xs, left, width),
    my = mask(ys, top, height);
  const { data } = image;
  for (let y = -2; y < height + 2; y++) {
    check();
    for (let x = -2; x < width + 2; x++) {
      const dx = left + x + 0.5 - cx,
        dy = top + y + 0.5 - cy;
      const u = Math.floor(cx + cos * dx - sin * dy),
        v = Math.floor(cy + sin * dx + cos * dy);
      const i = (v * image.width + u) * 4;
      if (data[i + 3] !== 255) return false;
      const a = mx[x + 2],
        b = my[y + 2];
      if (x === -2 || y === -2 || x === width + 1 || y === height + 1) {
        if (Math.min(data[i], data[i + 1], data[i + 2]) < 210) return false;
      } else if (
        (a === 2 && y >= 1 && y < height - 1) ||
        (b === 2 && x >= 1 && x < width - 1)
      ) {
        if (Math.max(data[i], data[i + 1], data[i + 2]) > 205) return false;
      } else if (!a && !b) {
        const j = (y * width + x) * 4;
        pixels[j] = data[i];
        pixels[j + 1] = data[i + 1];
        pixels[j + 2] = data[i + 2];
      }
    }
  }
  return true;
}

// Project the entire first-pass rectangle. Partial overlap with the table's
// outer edge is ambiguous and must never erase a neighboring paragraph.
export function alignBox(
  { x0, x1, y0, y1 }: OcrBox["bbox"],
  { cx, cy, cos, sin }: Grid["skew"],
) {
  const dx = (x0 + x1) / 2 - cx,
    dy = (y0 + y1) / 2 - cy;
  const x = cx + cos * dx + sin * dy,
    y = cy + cos * dy - sin * dx;
  const w = (cos * (x1 - x0) + Math.abs(sin) * (y1 - y0)) / 2;
  const h = (cos * (y1 - y0) + Math.abs(sin) * (x1 - x0)) / 2;
  return { x0: x - w, x1: x + w, y0: y - h, y1: y + h };
}
