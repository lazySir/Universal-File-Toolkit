export interface OcrBackgroundImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
export interface OcrBackgroundLine {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}
export interface OcrBackgroundResult {
  pixels: Uint8ClampedArray;
  editableLineIndexes: number[];
  editableLineColors: string[];
  preservedLineIndexes: number[];
}

const MAX_PIXELS = 8_000_000;
const MAX_DIMENSION = 4096;
const MAX_LINES = 10_000;
const MAX_LINE_PIXELS = 500_000;
const MAX_ANALYSIS_PIXELS = 16_000_000;
const MAX_OVERLAP_CHECKS = 200_000;
const CHECK_INTERVAL = 4096;

interface Rectangle {
  left: number;
  top: number;
  right: number;
  bottom: number;
  index: number;
  textWidth: number;
  textHeight: number;
}

/**
 * Conservative removal for OCR lines on flat, opaque backgrounds. This is not
 * general inpainting: photos, texture, crossing rules, overlapping OCR boxes and
 * ambiguous foreground shapes remain in the image, with no editable overlay.
 * Every line is validated against the original pixels before its whole box is
 * replaced. The input is never mutated, including when cancellation throws.
 */
export function cleanOcrBackground(
  image: OcrBackgroundImage,
  lines: readonly OcrBackgroundLine[],
  shouldCancel?: () => void,
): OcrBackgroundResult {
  shouldCancel?.();
  const { data, width, height } = image;
  if (
    !(data instanceof Uint8ClampedArray) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_DIMENSION ||
    height > MAX_DIMENSION ||
    width * height > MAX_PIXELS ||
    data.length !== width * height * 4 ||
    !Array.isArray(lines) ||
    lines.length > MAX_LINES
  )
    throw new RangeError(
      "The OCR background exceeds the supported image or line limits.",
    );

  let work = 0;
  const check = () => {
    if (++work % CHECK_INTERVAL === 0) shouldCancel?.();
  };
  let area = 0;
  let textLength = 0;
  const boxes: Rectangle[] = lines.map((line, index) => {
    check();
    const box = line?.bbox;
    if (
      typeof line?.text !== "string" ||
      line.text.length > 500_000 ||
      !box ||
      ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) ||
      box.x0 < 0 ||
      box.y0 < 0 ||
      box.x1 > width ||
      box.y1 > height ||
      box.x1 <= box.x0 ||
      box.y1 <= box.y0
    )
      throw new RangeError("The OCR background contains invalid line bounds.");
    textLength += line.text.length;
    if (textLength > 500_000)
      throw new RangeError("The OCR background contains too much line text.");
    const textWidth = Math.ceil(box.x1) - Math.floor(box.x0);
    const textHeight = Math.ceil(box.y1) - Math.floor(box.y0);
    // Tesseract ink bounds may omit a one-pixel antialiased fringe. Verify it
    // together with the glyphs instead of mistaking it for textured paper.
    const fringe = Math.max(1, Math.min(2, Math.round(textHeight * 0.03)));
    const rectangle = {
      left: Math.max(0, Math.floor(box.x0) - fringe),
      top: Math.max(0, Math.floor(box.y0) - fringe),
      right: Math.min(width, Math.ceil(box.x1) + fringe),
      bottom: Math.min(height, Math.ceil(box.y1) + fringe),
      index,
      textWidth,
      textHeight,
    };
    area +=
      (rectangle.right - rectangle.left) * (rectangle.bottom - rectangle.top);
    return rectangle;
  });
  shouldCancel?.();
  const pixels = new Uint8ClampedArray(data);
  const allPreserved = (): OcrBackgroundResult => ({
    pixels,
    editableLineIndexes: [],
    editableLineColors: [],
    preservedLineIndexes: boxes.map((box) => box.index),
  });
  // Excessive repeated boxes should consume neither unbounded time nor memory.
  if (area > MAX_ANALYSIS_PIXELS) return allPreserved();

  const overlapping = new Set<number>();
  const ordered = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);
  let active: Rectangle[] = [];
  let comparisons = 0;
  for (const box of ordered) {
    active = active.filter((other) => other.bottom > box.top);
    for (const other of active) {
      check();
      if (++comparisons > MAX_OVERLAP_CHECKS) return allPreserved();
      if (other.left < box.right && other.right > box.left) {
        overlapping.add(box.index);
        overlapping.add(other.index);
      }
    }
    active.push(box);
  }

  const editableLineIndexes: number[] = [];
  const editableLineColors: string[] = [];
  const preservedLineIndexes: number[] = [];
  for (const box of boxes) {
    shouldCancel?.();
    const boxWidth = box.right - box.left;
    const boxHeight = box.bottom - box.top;
    const size = boxWidth * boxHeight;
    const line = lines[box.index];
    const preserve = () => preservedLineIndexes.push(box.index);
    const margin = Math.max(2, Math.min(6, Math.round(boxHeight * 0.12)));
    if (
      overlapping.has(box.index) ||
      !line.text.trim() ||
      boxWidth < 3 ||
      boxHeight < 5 ||
      size > MAX_LINE_PIXELS ||
      box.left < margin ||
      box.top < margin ||
      box.right + margin > width ||
      box.bottom + margin > height
    ) {
      preserve();
      continue;
    }

    const minimum = [255, 255, 255];
    const maximum = [0, 0, 0];
    const sum = [0, 0, 0];
    let count = 0;
    let opaque = true;
    for (let y = box.top - margin; y < box.bottom + margin; y++) {
      for (let x = box.left - margin; x < box.right + margin; x++) {
        if (x >= box.left && x < box.right && y >= box.top && y < box.bottom)
          continue;
        check();
        const offset = (y * width + x) * 4;
        if (data[offset + 3] !== 255) opaque = false;
        for (let channel = 0; channel < 3; channel++) {
          const value = data[offset + channel];
          minimum[channel] = Math.min(minimum[channel], value);
          maximum[channel] = Math.max(maximum[channel], value);
          sum[channel] += value;
        }
        count++;
      }
    }
    if (
      !opaque ||
      maximum.some((value, channel) => value - minimum[channel] > 6)
    ) {
      preserve();
      continue;
    }
    const background = sum.map((value) => Math.round(value / count));
    const tolerance = Math.max(
      6,
      ...maximum.map((value, channel) => value - minimum[channel] + 3),
    );
    const mask = new Uint8Array(size);
    const ink = [0, 0, 0];
    let inkDistance = 0;
    let foreground = 0;
    let safe = true;
    let horizontalRun = 0;
    let longestHorizontal = 0;
    const verticalRuns = new Uint16Array(boxWidth);
    let longestVertical = 0;
    for (let y = 0; y < boxHeight; y++) {
      horizontalRun = 0;
      for (let x = 0; x < boxWidth; x++) {
        check();
        const offset = ((y + box.top) * width + x + box.left) * 4;
        if (data[offset + 3] !== 255) safe = false;
        const delta = [0, 1, 2].map(
          (channel) => data[offset + channel] - background[channel],
        );
        const distance = delta.reduce(
          (value, channel) => value + channel * channel,
          0,
        );
        if (Math.max(...delta.map(Math.abs)) > tolerance) {
          mask[y * boxWidth + x] = 1;
          foreground++;
          longestHorizontal = Math.max(longestHorizontal, ++horizontalRun);
          longestVertical = Math.max(longestVertical, ++verticalRuns[x]);
          if (distance > inkDistance) {
            inkDistance = distance;
            for (let channel = 0; channel < 3; channel++)
              ink[channel] = data[offset + channel];
          }
        } else {
          horizontalRun = 0;
          verticalRuns[x] = 0;
        }
      }
    }
    if (
      !safe ||
      foreground < 8 ||
      foreground > size * 0.6 ||
      inkDistance < 40 * 40 ||
      longestHorizontal >=
        Math.min(
          Math.max(12, box.textHeight * 1.8),
          Math.max(12, box.textWidth * 0.9),
        )
    ) {
      preserve();
      continue;
    }

    // Flat paper plus a single ink color should explain every non-background
    // pixel, including antialiasing. Different colors imply graphics/texture.
    const vector = ink.map((value, channel) => value - background[channel]);
    for (let index = 0; index < size && safe; index++) {
      check();
      if (!mask[index]) continue;
      const x = index % boxWidth;
      const y = Math.floor(index / boxWidth);
      const offset = ((y + box.top) * width + x + box.left) * 4;
      const fraction =
        vector.reduce(
          (value, channel, component) =>
            value +
            channel * (data[offset + component] - background[component]),
          0,
        ) / inkDistance;
      if (
        fraction < 0 ||
        fraction > 1.05 ||
        vector.some(
          (value, channel) =>
            Math.abs(
              data[offset + channel] - background[channel] - fraction * value,
            ) > 12,
        )
      )
        safe = false;
    }
    if (!safe) {
      preserve();
      continue;
    }

    const queue = new Int32Array(foreground);
    let significant = 0;
    let specks = 0;
    let foregroundLeft = boxWidth;
    let foregroundTop = boxHeight;
    let foregroundRight = 0;
    let foregroundBottom = 0;
    for (let start = 0; start < size && safe; start++) {
      check();
      if (mask[start] !== 1) continue;
      let head = 0;
      let tail = 1;
      queue[0] = start;
      mask[start] = 2;
      let left = boxWidth;
      let top = boxHeight;
      let right = 0;
      let bottom = 0;
      while (head < tail) {
        check();
        const index = queue[head++];
        const x = index % boxWidth;
        const y = Math.floor(index / boxWidth);
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= boxWidth || ny >= boxHeight) continue;
            const next = ny * boxWidth + nx;
            if (mask[next] !== 1) continue;
            mask[next] = 2;
            queue[tail++] = next;
          }
        }
      }
      foregroundLeft = Math.min(foregroundLeft, left);
      foregroundTop = Math.min(foregroundTop, top);
      foregroundRight = Math.max(foregroundRight, right);
      foregroundBottom = Math.max(foregroundBottom, bottom);
      const componentWidth = right - left;
      const componentHeight = bottom - top;
      if (tail < 3) specks += tail;
      else significant++;
      // Small same-ink marks can be graphics even when the surrounding line
      // looks like text. Prefer keeping ambiguous blocks, dashes and closed
      // boxes, including punctuation or glyphs with those shapes.
      let closedOutline = componentWidth >= 4 && componentHeight >= 4;
      if (closedOutline) {
        for (let x = left; x < right; x++) {
          check();
          if (
            mask[top * boxWidth + x] !== 2 ||
            mask[(bottom - 1) * boxWidth + x] !== 2
          ) {
            closedOutline = false;
            break;
          }
        }
        for (let y = top; y < bottom && closedOutline; y++) {
          check();
          if (
            mask[y * boxWidth + left] !== 2 ||
            mask[y * boxWidth + right - 1] !== 2
          )
            closedOutline = false;
        }
      }
      if (
        componentWidth > boxHeight * 1.6 ||
        (componentWidth >= 3 &&
          componentHeight >= 3 &&
          tail / (componentWidth * componentHeight) > 0.82) ||
        (componentHeight <= 2 &&
          componentWidth >= Math.max(4, componentHeight * 3)) ||
        closedOutline ||
        (longestVertical >= box.textHeight * 0.95 &&
          componentWidth <= Math.max(2, box.textHeight * 0.1) &&
          componentHeight >= box.textHeight * 0.95)
      )
        safe = false;
    }
    const characters = [...line.text.replace(/\s/gu, "")].length;
    if (
      !safe ||
      specks > Math.max(6, foreground * 0.01) ||
      significant < Math.max(1, Math.floor(characters / 3)) ||
      foregroundRight - foregroundLeft < boxWidth * 0.55 ||
      foregroundBottom - foregroundTop < boxHeight * 0.55
    ) {
      preserve();
      continue;
    }

    // Commit only after the complete original line passed every check. Filling
    // the flat box also removes very light antialiasing below the ink threshold.
    shouldCancel?.();
    for (let y = box.top; y < box.bottom; y++) {
      for (let x = box.left; x < box.right; x++) {
        check();
        const offset = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel++)
          pixels[offset + channel] = background[channel];
      }
    }
    editableLineIndexes.push(box.index);
    editableLineColors.push(
      ink
        .map((channel) => channel.toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase(),
    );
  }
  shouldCancel?.();
  return {
    pixels,
    editableLineIndexes,
    editableLineColors,
    preservedLineIndexes,
  };
}
