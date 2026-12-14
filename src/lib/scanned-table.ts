import {
  MAX_OCR_CHARACTERS,
  MAX_OCR_LINES,
  type OcrBox,
  type OcrPage,
  type OcrRectangle,
} from "./ocr";
import type { PdfRule } from "./pdf-rules";
import { PDF_RENDER_LIMITS } from "./pdf-runtime";

interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

// Pixel intervals are half-open. Only straight, uninterrupted rules qualify.
interface Stroke {
  start: number;
  end: number;
  from: number;
  to: number;
}

const MAX_STROKES = 512;
const MAX_CROP_PIXELS = 4_000_000;
// Include the gray fringe of thin, antialiased rules at intersections.
const RULE_MAX = 205;

function strokes(image: Raster, vertical: boolean, check: () => void) {
  const { width, height, data } = image;
  const length = vertical ? height : width;
  const count = vertical ? width : height;
  const stride = vertical ? width * 4 : 4;
  const minimum = Math.max(48, Math.ceil(length / 24));
  const result: Stroke[] = [];
  let previous = new Map<number, Stroke>();
  for (let across = 0; across < count; across++) {
    check();
    const current = new Map<number, Stroke>();
    let start = 0;
    let index = (vertical ? across : across * width) * 4;
    for (let i = 0; i <= length; i++, index += stride) {
      if (
        i < length &&
        data[index + 3] === 255 &&
        data[index] <= RULE_MAX &&
        data[index + 1] <= RULE_MAX &&
        data[index + 2] <= RULE_MAX
      )
        continue;
      if (i - start >= minimum) {
        let stroke = previous.get(start);
        if (!stroke || stroke.end !== i) {
          if (result.length >= MAX_STROKES) return [];
          stroke = { start, end: i, from: across, to: across + 1 };
          result.push(stroke);
        } else stroke.to++;
        current.set(start, stroke);
      }
      start = i + 1;
    }
    previous = current;
  }
  return result;
}

function midpoint(edge: Stroke) {
  return (edge.from + edge.to) / 2;
}

function validAxis(axis: Stroke[], scale: number, spacing: number) {
  return axis.every(
    (edge, i) =>
      edge.to - edge.from <= 8 &&
      (edge.to - edge.from) * scale <= 2.5 &&
      (!i ||
        (edge.from - axis[i - 1].to >= 8 &&
          (midpoint(edge) - midpoint(axis[i - 1])) * scale >= spacing)),
  );
}

/** A complete scan grid has coextensive horizontal and vertical strokes. A
 * short divider, second grid or incomplete intersection is ambiguous. */
function rectangle(horizontal: Stroke[], vertical: Stroke[]) {
  const groups = new Map<string, Stroke[]>();
  for (const edge of horizontal) {
    const key = `${edge.start}:${edge.end}`;
    const group = groups.get(key) ?? [];
    group.push(edge);
    groups.set(key, group);
  }
  let found: { xs: Stroke[]; ys: Stroke[] } | undefined;
  for (const ys of groups.values()) {
    if (ys.length < 3 || ys.length > 201) continue;
    const { start: left, end: right } = ys[0];
    const top = ys[0].from,
      bottom = ys[ys.length - 1].to;
    const xs = vertical.filter(
      (e) => e.from < right && e.to > left && e.start < bottom && e.end > top,
    );
    if (
      xs.length < 3 ||
      xs.length > 25 ||
      (xs.length - 1) * (ys.length - 1) > 1024 ||
      xs[0].from !== left ||
      xs[xs.length - 1].to !== right ||
      xs.some((e) => e.start !== top || e.end !== bottom) ||
      horizontal.some(
        (e) =>
          e.from < bottom &&
          e.to > top &&
          e.start < right &&
          e.end > left &&
          (e.start !== left || e.end !== right),
      )
    )
      continue;
    if (found) return;
    found = { xs, ys };
  }
  return found;
}

/** Copy cell interiors onto white paper. Retain the original pixels for the
 * first OCR pass and only use visible raster evidence for scan geometry. */
export function findScannedGrid(
  image: Raster,
  page: { width: number; height: number },
  check: () => void = () => {},
) {
  check();
  const { width, height, data } = image;
  if (
    ![width, height].every(
      (n) =>
        Number.isInteger(n) && n > 0 && n <= PDF_RENDER_LIMITS.maxDimension,
    ) ||
    width * height > PDF_RENDER_LIMITS.maxPixels ||
    !(data instanceof Uint8ClampedArray) ||
    data.length !== width * height * 4 ||
    ![page.width, page.height].every((n) => Number.isFinite(n) && n > 0)
  )
    return;
  const horizontal = strokes(image, false, check);
  if (horizontal.length < 3) return;
  const grid = rectangle(horizontal, strokes(image, true, check));
  if (!grid) return;
  const { xs, ys } = grid;
  const sx = page.width / width,
    sy = page.height / height;
  if (!validAxis(xs, sx, 10) || !validAxis(ys, sy, 6)) return;
  const { start: left, end: right } = ys[0];
  const { start: top, end: bottom } = xs[0];
  const w = right - left,
    h = bottom - top;
  if (w * h > MAX_CROP_PIXELS) return;
  const pixels = new Uint8ClampedArray(w * h * 4).fill(255);
  const occupied = new Set<number>();
  for (let r = 1; r < ys.length; r++) {
    const y0 = ys[r - 1].to,
      y1 = ys[r].from;
    for (let c = 1; c < xs.length; c++) {
      const x0 = xs[c - 1].to,
        x1 = xs[c].from;
      let ink = 0;
      for (let y = y0; y < y1; y++) {
        check();
        const start = (y * width + x0) * 4;
        for (let x = x0, i = start; x < x1; x++, i += 4) {
          if (data[i + 3] !== 255) return;
          if (Math.min(data[i], data[i + 1], data[i + 2]) >= 210) continue;
          // A dark neighbor could be a glyph joined to the line, or a
          // partial divider too short for the directional run detector.
          if (x === x0 || x === x1 - 1 || y === y0 || y === y1 - 1) return;
          ink++;
        }
        pixels.set(
          data.subarray(start, start + (x1 - x0) * 4),
          ((y - top) * w + x0 - left) * 4,
        );
      }
      if (ink > (x1 - x0) * (y1 - y0) * 0.3) return;
      if (ink >= 6) occupied.add((r - 1) * (xs.length - 1) + c - 1);
    }
  }
  if (
    occupied.size < 3 ||
    occupied.size * 4 < (xs.length - 1) * (ys.length - 1) ||
    new Set([...occupied].map((i) => Math.floor(i / (xs.length - 1)))).size <
      2 ||
    new Set([...occupied].map((i) => i % (xs.length - 1))).size < 2
  )
    return;
  const rules: PdfRule[] = [];
  for (const [vertical, axis, cross, scale, along] of [
    [false, ys, xs, sy, sx],
    [true, xs, ys, sx, sy],
  ] as const) {
    for (const edge of axis)
      rules.push({
        vertical,
        at: midpoint(edge) * scale,
        start: midpoint(cross[0]) * along,
        end: midpoint(cross[cross.length - 1]) * along,
      });
  }
  return { left, top, width: w, height: h, pixels, rules, xs, ys, occupied };
}

type Scan = NonNullable<ReturnType<typeof findScannedGrid>>;

// Adjacent prose precludes a ruled table. If a single unusually wide gap
// separates two aligned lines, spend the optional reading on that gap only.
export function findAsideGap(scan: Scan, page: OcrPage, pageWidth: number) {
  const right = scan.left + scan.width;
  const notes = page.lines
    .filter(
      ({ text, bbox: b }) =>
        text.trim() &&
        b.y0 >= scan.top &&
        b.y1 <= scan.top + scan.height &&
        (b.x1 <= scan.left || b.x0 >= right),
    )
    .sort((a, b) => a.bbox.y0 - b.bbox.y0);
  let gap: OcrRectangle | undefined;
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1].bbox,
      b = notes[i].bbox;
    const leftSide = a.x1 <= scan.left,
      nextLeft = b.x1 <= scan.left;
    const left = leftSide ? 0 : right;
    const width = leftSide ? scan.left : pageWidth - right;
    const height = b.y0 - a.y1;
    const first = a.y1 - a.y0,
      second = b.y1 - b.y0;
    if (
      leftSide !== nextLeft ||
      Math.abs(a.x0 - b.x0) > Math.min(first, second) ||
      height < Math.max(first, second) * 1.5 ||
      height > Math.min(first, second) * 6 ||
      width * height > MAX_CROP_PIXELS
    )
      continue;
    if (gap) return;
    gap = {
      left: Math.ceil(left),
      top: Math.ceil(a.y1),
      width: Math.floor(width),
      height: Math.floor(b.y0) - Math.ceil(a.y1),
    };
  }
  if (!gap || gap.width <= 0 || gap.height <= 0) return;
  const { left, top, width, height } = gap;
  if (
    page.lines.some(
      ({ bbox: b }) =>
        b.x1 > left && b.x0 < left + width && b.y1 > top && b.y0 < top + height,
    )
  )
    return;
  return gap;
}

// SetRectangle returns coordinates relative to the full image. Only add a
// single confident line wholly inside the unoccupied area, never replace text.
export function recoverAsideLine(
  gap: OcrRectangle,
  original: OcrPage,
  reading: OcrPage,
): OcrPage | undefined {
  if (
    reading.confidence < 85 ||
    reading.lines.length !== 1 ||
    original.lines.length >= MAX_OCR_LINES
  )
    return;
  const line = reading.lines[0];
  const { x0, x1, y0, y1 } = line.bbox;
  if (
    !line.text.trim() ||
    line.confidence < 85 ||
    x0 < gap.left ||
    x1 > gap.left + gap.width ||
    y0 < gap.top ||
    y1 > gap.top + gap.height
  )
    return;
  const lines = [...original.lines, line];
  const text = lines.map((l) => l.text).join("\n");
  if (text.length > MAX_OCR_CHARACTERS) return;
  return {
    lines,
    text,
    confidence: Math.min(original.confidence, reading.confidence),
  };
}

const compact = (text: string) => text.replace(/\s+/g, "");

function interval(edges: Stroke[], start: number, end: number) {
  return (
    edges.findIndex(
      (edge, index) =>
        index > 0 && start >= edges[index - 1].to && end <= edge.from,
    ) - 1
  );
}

// A crop can recover characters missed at the start of a row. Compare the
// visible tokens in order, without permitting a changed number (3 -> 38).
function keepsReading(line: string, nearby: OcrBox[]) {
  const recovered = nearby.map((item) => item.text).join(" ");
  const numbers = (text: string) => text.match(/[+-]?\d+(?:[.,]\d+)*/gu) ?? [];
  const earlier = numbers(line);
  if (earlier.length && earlier.join(" ") !== numbers(recovered).join(" "))
    return false;
  const reading = compact(recovered);
  let start = 0;
  for (const token of line.trim().split(/\s+/u)) {
    const index = reading.indexOf(token, start);
    if (index < 0) return false;
    start = index + token.length;
  }
  return true;
}

/** Split the block OCR by word coordinates, keeping same-cell words in their
 * recognized order. Do not substitute a partial or ambiguous second reading. */
export function recoverScanTable(
  scan: Scan,
  original: OcrPage,
  crop: OcrPage,
): OcrPage | undefined {
  if (crop.confidence < 70) return;
  const { left, top, width, height, xs, ys, occupied } = scan;
  const columns = xs.length - 1;
  const filled = new Set<number>();
  const cells: OcrBox[] = [];
  for (const line of crop.lines) {
    if (!line.text.trim()) continue;
    const words = line.words?.length ? line.words : [line];
    if (compact(words.map((word) => word.text).join("")) !== compact(line.text))
      return;
    let previous = -1;
    for (const word of words) {
      const text = word.text.trim();
      if (!text) continue;
      const x0 = word.bbox.x0 + left,
        x1 = word.bbox.x1 + left;
      const y0 = word.bbox.y0 + top,
        y1 = word.bbox.y1 + top;
      const r = interval(ys, y0, y1),
        c = interval(xs, x0, x1);
      const slot = r * columns + c;
      if (r < 0 || c < 0 || !occupied.has(slot)) return;
      filled.add(slot);
      const confidence = Math.min(line.confidence, word.confidence);
      if (slot !== previous) {
        cells.push({ text, confidence, bbox: { x0, y0, x1, y1 } });
      } else {
        const cell = cells[cells.length - 1];
        const box = cell.bbox;
        const join =
          /\p{Script=Han}$/u.test(cell.text) &&
          /^\p{Script=Han}/u.test(text) &&
          x0 - box.x1 < (y1 - y0) * 0.75;
        cell.text += (join ? "" : " ") + text;
        cell.confidence = Math.min(cell.confidence, confidence);
        box.x0 = Math.min(x0, box.x0);
        box.x1 = Math.max(x1, box.x1);
        box.y0 = Math.min(y0, box.y0);
        box.y1 = Math.max(y1, box.y1);
      }
      previous = slot;
    }
  }
  if (filled.size !== occupied.size) return;
  const before: OcrBox[] = [],
    after: OcrBox[] = [];
  let comparisons = 0,
    characters = 0;
  for (const line of original.lines) {
    if (!line.text.trim()) continue;
    const { x0, x1, y0, y1 } = line.bbox;
    if (y1 <= top) before.push(line);
    else if (y0 >= top + height) after.push(line);
    else {
      if (x0 < left || x1 > left + width || y0 < top || y1 > top + height)
        return;
      // Border artifacts can span an entire row. Never discard a number or
      // a reading confined to one cell, even at low confidence.
      if (
        line.confidence < 70 &&
        !/\d/u.test(line.text) &&
        x1 - x0 >= width * 0.9
      )
        continue;
      comparisons += cells.length;
      if (comparisons > 200_000) return;
      const nearby = cells.filter(
        ({ bbox: b }) => b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1,
      );
      characters += nearby.reduce((sum, cell) => sum + cell.text.length, 0);
      if (characters > 1_000_000 || !keepsReading(line.text, nearby)) return;
    }
  }
  const lines = [...before, ...cells, ...after];
  if (lines.length > MAX_OCR_LINES) return;
  const text = lines.map((line) => line.text).join("\n");
  if (text.length > MAX_OCR_CHARACTERS) return;
  return {
    text,
    lines,
    confidence:
      before.length || after.length
        ? Math.min(original.confidence, crop.confidence)
        : crop.confidence,
  };
}
