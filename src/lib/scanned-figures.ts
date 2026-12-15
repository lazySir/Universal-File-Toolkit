import type { OcrRectangle } from "./ocr";
import { PDF_RENDER_LIMITS } from "./pdf-runtime";

const PAPER_MIN = 247;
const MAX_PANELS = 8;

type Raster = Pick<ImageData, "width" | "height" | "data">;

// Require broad runs of saturated ink in two color families. Thin strokes
// (letters, borders) and a single wash of color are weak evidence.
function hasColorRegions(image: Raster, box: OcrRectangle, check: () => void) {
  const { left, top, width, height } = box;
  const { data } = image;
  const colors = [0, 0, 0];
  const coverage = new Uint16Array(width);
  const minRun = Math.max(5, Math.ceil(width * 0.035));
  for (let y = top; y < top + height; y++) {
    check();
    let rowInk = 0;
    let last = -1,
      run = 0;
    for (let x = left; x < left + width; x++) {
      const i = (y * image.width + x) * 4;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      const low = Math.min(r, g, b);
      if (low < PAPER_MIN) {
        coverage[x - left]++;
        rowInk++;
      }
      const peak = Math.max(r, g, b);
      const color = peak - low < 64 ? -1 : peak === r ? 0 : peak === g ? 1 : 2;
      run = color === last ? run + 1 : 1;
      last = color;
      if (color >= 0 && run >= minRun)
        colors[color] += run === minRun ? run : 1;
    }
    if (rowInk < width / 2) return false;
  }
  // A vertical gutter or a few stray marks must not join unrelated figures.
  if (coverage.some((n) => n < height / 2)) return false;
  const area = width * height;
  return (
    colors.filter((n) => n >= area * 0.015).length >= 2 &&
    colors.reduce((sum, n) => sum + n, 0) >= area * 0.07
  );
}

/** Find dense rectangular panels between blank rows on white paper. Only
 * inspect the final visible raster. Return disjoint bounds in pixel order. */
export function findScannedFigures(
  image: Raster,
  check: () => void = () => {},
): OcrRectangle[] {
  check();
  const { width, height, data } = image;
  if (
    ![width, height].every(
      (n) =>
        Number.isInteger(n) && n > 0 && n <= PDF_RENDER_LIMITS.maxDimension,
    ) ||
    width * height > PDF_RENDER_LIMITS.maxPixels ||
    !(data instanceof Uint8ClampedArray) ||
    data.length !== width * height * 4
  )
    return [];

  const panels: OcrRectangle[] = [];
  let top = 0,
    left = width,
    right = 0,
    ink = 0;
  for (let y = 0; y < height; y++) {
    check();
    let count = 0;
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      if (data[i + 3] !== 255) return [];
      if (Math.min(data[i], data[i + 1], data[i + 2]) >= PAPER_MIN) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      count++;
    }
    if (count) {
      ink += count;
      continue;
    }
    // A blank row closes the entire band. A panel that reaches the page
    // boundary, includes side text, or spans most of the page is ambiguous.
    if (ink) {
      const w = right - left,
        h = y - top,
        area = w * h;
      const box = { left, top, width: w, height: h };
      if (
        top >= 2 &&
        y <= height - 2 &&
        left >= 2 &&
        right <= width - 2 &&
        w >= Math.max(48, width * 0.12) &&
        h >= Math.max(24, height * 0.04) &&
        w <= h * 5 &&
        h <= w * 3 &&
        area <= width * height * 0.35 &&
        ink >= area * 0.9 &&
        hasColorRegions(image, box, check)
      ) {
        panels.push(box);
        if (panels.length > MAX_PANELS) return [];
      }
      left = width;
      right = ink = 0;
    }
    top = y + 1;
  }
  return panels;
}
