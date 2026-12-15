import { scannedAmount } from "./scanned-amount";
import { alignBox, copySkewedCells, skewedGrid } from "./scanned-table-skew";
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

// Pixel intervals are half-open. The gap covers all missing pixels across the stroke width.
interface Stroke {
  start: number;
  end: number;
  from: number;
  to: number;
  gap?: { start: number; end: number };
}

const MAX_STROKES = 512;
const MAX_CROP_PIXELS = 4_000_000;
// Include the gray fringe of thin, antialiased rules at intersections.
const RULE_MAX = 205;
const MIN_FLANK = 16;
const PAPER_MIN = 210;

function maxGapPixels(pointsPerPixel: number) {
  // A one-point gap can round just below 3 pixels when taking the reciprocal.
  return Math.min(3, Math.floor((1 + Number.EPSILON) / pointsPerPixel));
}

function isRule(data: Uint8ClampedArray, i: number) {
  return (
    data[i + 3] === 255 &&
    data[i] <= RULE_MAX &&
    data[i + 1] <= RULE_MAX &&
    data[i + 2] <= RULE_MAX
  );
}

// Join a single paper-colored dropout only between two substantial dark runs.
// Work in the scan's coordinates without changing the image supplied to OCR.
function paperGap(
  data: Uint8ClampedArray,
  index: number,
  stride: number,
  limit: number,
) {
  for (let size = 1; size <= limit; size++) {
    if (
      data[index + 3] !== 255 ||
      Math.min(data[index], data[index + 1], data[index + 2]) < PAPER_MIN
    )
      return 0;
    index += stride;
    if (!isRule(data, index)) continue;
    for (let j = 1; j < MIN_FLANK; j++)
      if (!isRule(data, index + j * stride)) return 0;
    return size;
  }
  return 0;
}

function strokes(
  image: Raster,
  vertical: boolean,
  scale: number,
  check: () => void,
) {
  const { width, height, data } = image;
  const length = vertical ? height : width;
  const count = vertical ? width : height;
  const stride = vertical ? width * 4 : 4;
  const minimum = Math.max(48, Math.ceil(length / 24));
  const maxGap = maxGapPixels(scale);
  const result: Stroke[] = [];
  let previous = new Map<number, Stroke>();
  for (let across = 0; across < count; across++) {
    check();
    const current = new Map<number, Stroke>();
    let start = 0;
    let gap: Stroke["gap"];
    let index = (vertical ? across : across * width) * 4;
    for (let i = 0; i <= length; i++, index += stride) {
      if (i < length && isRule(data, index)) continue;
      if (!gap && i - start >= MIN_FLANK && i + MIN_FLANK < length) {
        const size = paperGap(
          data,
          index,
          stride,
          Math.min(maxGap, length - i - MIN_FLANK),
        );
        if (size) {
          gap = { start: i, end: i + size };
          i += size;
          index += size * stride;
          continue;
        }
      }
      if (i - start >= minimum) {
        let stroke = previous.get(start);
        if (!stroke || stroke.end !== i) {
          if (result.length >= MAX_STROKES) return [];
          stroke = { start, end: i, from: across, to: across + 1 };
          result.push(stroke);
        } else stroke.to++;
        if (gap) {
          if (!stroke.gap) stroke.gap = gap;
          else {
            stroke.gap.start = Math.min(stroke.gap.start, gap.start);
            stroke.gap.end = Math.max(stroke.gap.end, gap.end);
          }
        }
        current.set(start, stroke);
      }
      gap = undefined;
      start = i + 1;
    }
    previous = current;
  }
  return result;
}

function midpoint(edge: Stroke) {
  return (edge.from + edge.to) / 2;
}

// A crossing needs actual ink in both directions. Never use two inferred
// segments to create a corner, or join gaps at different points on a thick rule.
function validGap(
  gap: NonNullable<Stroke["gap"]>,
  cross: Stroke[],
  scale: number,
) {
  return (
    gap.end - gap.start <= maxGapPixels(scale) &&
    cross.every((edge) => edge.to <= gap.start || edge.from >= gap.end)
  );
}

function validAxis(
  axis: Stroke[],
  cross: Stroke[],
  scale: number,
  along: number,
  spacing: number,
) {
  return axis.every(
    (edge, i) =>
      edge.to - edge.from <= 8 &&
      (edge.to - edge.from) * scale <= 2.5 &&
      (!edge.gap || validGap(edge.gap, cross, along)) &&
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
  allowSkew = false,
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
  const sx = page.width / width,
    sy = page.height / height;
  const horizontal = strokes(image, false, sx, check);
  const aligned =
    horizontal.length >= 3
      ? rectangle(horizontal, strokes(image, true, sy, check))
      : undefined;
  const rotated = !aligned && allowSkew ? skewedGrid(image, check) : undefined;
  const grid = aligned ?? rotated;
  if (!grid) return;
  const { xs, ys } = grid;
  if (!validAxis(xs, ys, sx, sy, 10) || !validAxis(ys, xs, sy, sx, 6)) return;
  const { start: left, end: right } = ys[0];
  const { start: top, end: bottom } = xs[0];
  const w = right - left,
    h = bottom - top;
  if (w * h > MAX_CROP_PIXELS) return;
  const pixels = new Uint8ClampedArray(w * h * 4).fill(255);
  if (rotated && !copySkewedCells(image, rotated, pixels, check)) return;
  const source = rotated ? pixels : data;
  const padding = rotated ? 2 : 1;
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
        const dest = ((y - top) * w + x0 - left) * 4;
        const start = rotated ? dest : (y * width + x0) * 4;
        for (let x = x0, i = start; x < x1; x++, i += 4) {
          if (source[i + 3] !== 255) return;
          if (Math.min(source[i], source[i + 1], source[i + 2]) >= PAPER_MIN)
            continue;
          // A dark neighbor could be a glyph joined to the line, or a
          // partial divider too short for the directional run detector.
          if (
            x < x0 + padding ||
            x >= x1 - padding ||
            y < y0 + padding ||
            y >= y1 - padding
          )
            return;
          ink++;
        }
        if (!rotated)
          pixels.set(data.subarray(start, start + (x1 - x0) * 4), dest);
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
  return {
    left,
    top,
    width: w,
    height: h,
    pixels,
    rules,
    xs,
    ys,
    occupied,
    skew: rotated?.skew,
  };
}

type Scan = NonNullable<ReturnType<typeof findScannedGrid>>;

// Adjacent prose precludes a ruled table. If a single unusually wide gap
// separates two aligned lines, spend the optional reading on that gap only.
export function findAsideGap(scan: Scan, page: OcrPage, pageWidth: number) {
  if (scan.skew) return;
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
  const numbers = (text: string) =>
    text.match(/[+−—–-]?\d+(?:[.,]\d+)*/gu) ?? [];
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

// The row text can still match after a surname or a number moves across a
// divider. Check the words that fit unambiguously in a single cell together,
// so a repeated word cannot be explained by the same occurrence twice.
function checkedLine(
  scan: Scan,
  line: OcrPage["lines"][number],
  nearby: OcrBox[],
) {
  if (!line.words?.length) return line.text;
  const words = line.words.filter((word) => word.text.trim());
  const raw = words.map((word) => word.text.trim()).join(" ");
  if (compact(raw) !== compact(line.text)) return;
  const { xs, ys, skew } = scan;
  const slot = (box: OcrBox["bbox"]) => {
    const r = interval(ys, box.y0, box.y1),
      c = interval(xs, box.x0, box.x1);
    return r < 0 || c < 0 ? -1 : r * (xs.length - 1) + c;
  };
  const groups = new Map<number, { words: OcrBox[]; cells: OcrBox[] }>();
  // A reordered group or a box straddling a divider cannot be used to
  // reconstruct decimal punctuation for the whole-line comparison.
  let ordered = raw === line.text.trim().replace(/\s+/gu, " ");
  let previous = -1;
  for (const word of words) {
    const index = slot(skew ? alignBox(word.bbox, skew) : word.bbox);
    if (index < 0 || index < previous) ordered = false;
    if (index < 0) continue;
    previous = index;
    const group = groups.get(index);
    if (group) group.words.push(word);
    else groups.set(index, { words: [word], cells: [] });
  }
  for (const cell of nearby) groups.get(slot(cell.bbox))?.cells.push(cell);
  const row: string[] = [];
  for (const { words, cells } of groups.values()) {
    const text =
      scannedAmount(words) ?? words.map((word) => word.text.trim()).join(" ");
    if (!keepsReading(text, cells)) return;
    row.push(text);
  }
  return ordered ? row.join(" ") : line.text;
}

// OCR sometimes reads parallel rules as a short run of identical glyphs.
const FRAME_MARKS = /^([EFH|])\1{1,3}$/u;

function matchesCellFrame(
  scan: Scan,
  frame: OcrBox["bbox"],
  word: OcrBox,
  singleWords: Map<number, OcrBox | undefined>,
) {
  const { xs, ys, pixels, width, left, top } = scan;
  const b = word.bbox;
  const r = interval(ys, b.y0, b.y1),
    c = interval(xs, b.x0, b.x1);
  if (word.confidence < 85 || singleWords.get(r * (xs.length - 1) + c) !== word)
    return false;
  const { x0, y0, x1, y1 } = frame;
  const rowHeight = ys[r + 1].from - ys[r].to;
  // Require both horizontal rules and at least one full side. Allow a small
  // overshoot into blank paper above or below, checked against the crop below.
  if (
    x0 < xs[c].from ||
    x0 > xs[c].to ||
    x1 < xs[c + 1].from ||
    x1 > xs[c + 1].to ||
    (x0 > xs[c].from && x1 < xs[c + 1].to) ||
    y0 > ys[r].from ||
    y1 < ys[r + 1].to ||
    ys[r].from - y0 > rowHeight / 10 ||
    y1 - ys[r + 1].to > rowHeight / 10 ||
    b.y1 - b.y0 > rowHeight / 2 ||
    b.x1 - b.x0 > (x1 - x0) / 2
  )
    return false;

  // Check the entire first-pass box, including overhang into adjacent rows.
  // A light, one-pixel subpixel fringe must touch a dark stroke inside the word.
  for (let y = Math.floor(y0); y < y1; y++) {
    const withinLine = y >= b.y0 && y < b.y1;
    for (let x = Math.floor(x0); x < x1; x++) {
      if (withinLine && x >= b.x0 && x < b.x1) continue;
      const i = ((y - top) * width + x - left) * 4;
      const red = pixels[i],
        green = pixels[i + 1],
        blue = pixels[i + 2];
      if (Math.min(red, green, blue) >= PAPER_MIN) continue;
      if (!withinLine || red + green + blue < 3 * PAPER_MIN) return false;
      if (x === b.x0 - 1 && isRule(pixels, i + 4)) continue;
      if (x === b.x1 && isRule(pixels, i - 4)) continue;
      return false;
    }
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
  if (original.invalidWordLayout || crop.confidence < 70) return;
  const { left, top, width, height, xs, ys, occupied } = scan;
  const columns = xs.length - 1;
  // Keep a unique word box only for cells with exactly one OCR word.
  const filled = new Map<number, OcrBox | undefined>();
  const cells: OcrBox[] = [];
  for (const line of crop.lines) {
    if (!line.text.trim()) continue;
    const words = line.words?.length ? line.words : [line];
    if (compact(words.map((word) => word.text).join("")) !== compact(line.text))
      return;
    let previous = -1;
    const cellWords: OcrBox[] = [];
    function finishCell() {
      const amount = scannedAmount(cellWords, scan);
      if (amount) cells[cells.length - 1].text = amount;
      cellWords.length = 0;
    }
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
      const confidence = Math.min(line.confidence, word.confidence);
      if (slot !== previous) {
        finishCell();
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
      filled.set(
        slot,
        !filled.has(slot) && line.words?.length
          ? cells[cells.length - 1]
          : undefined,
      );
      cellWords.push(word);
      previous = slot;
    }
    finishCell();
  }
  if (filled.size !== occupied.size) return;
  const before: OcrBox[] = [],
    after: OcrBox[] = [];
  let comparisons = 0,
    characters = 0,
    checkedPixels = 0;
  const band = scan.skew?.bounds ?? scan;
  for (const line of original.lines) {
    if (!line.text.trim()) continue;
    const { x0, x1, y0, y1 } = scan.skew
      ? alignBox(line.bbox, scan.skew)
      : line.bbox;
    if (line.bbox.y1 <= band.top) before.push(line);
    else if (line.bbox.y0 >= band.top + band.height) after.push(line);
    else {
      if (x0 < left || x1 > left + width || y0 < top || y1 > top + height)
        return;
      comparisons += cells.length;
      if (comparisons > 200_000) return;
      const nearby = cells.filter(
        ({ bbox: b }) => b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1,
      );
      characters += nearby.reduce((sum, cell) => sum + cell.text.length, 0);
      if (characters > 1_000_000) return;
      const reading = checkedLine(scan, line, nearby);
      if (reading === undefined) return;
      if (keepsReading(reading, nearby)) continue;
      if (
        scan.skew ||
        line.confidence >= 70 ||
        !FRAME_MARKS.test(line.text.trim())
      )
        return;
      // A wide cell can itself take up 90% of a grid. Require readings in
      // both outer columns before treating a line as a row-wide artifact.
      if (
        x1 - x0 >= width * 0.9 &&
        interval(ys, y0, y1) >= 0 &&
        nearby.some(({ bbox }) => bbox.x1 <= xs[1].from) &&
        nearby.some(({ bbox }) => bbox.x0 >= xs[columns - 1].to)
      )
        continue;

      checkedPixels +=
        (Math.ceil(x1) - Math.floor(x0)) * (Math.ceil(y1) - Math.floor(y0));
      if (
        checkedPixels > MAX_CROP_PIXELS ||
        line.confidence >= 50 ||
        crop.confidence < 85 ||
        nearby.length !== 1 ||
        !matchesCellFrame(scan, line.bbox, nearby[0], filled)
      )
        return;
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
