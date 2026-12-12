import { getTextLines, type TextLine } from "./text-layout";
import type { ConversionPage, PositionedText } from "./word-document";

export interface FlowParagraph {
  type: "paragraph";
  lines: TextLine[];
}

export interface FlowTable {
  type: "table";
  /** Rows contain cells, each retaining one source line and its styled fragments. */
  rows: TextLine[][];
}

export type FlowBlock = FlowParagraph | FlowTable;

interface LineMetrics {
  left: number;
  right: number;
  fontSize: number;
  bold: boolean;
  horizontal: boolean;
}

function metrics(line: TextLine): LineMetrics {
  let left = Infinity;
  let right = -Infinity;
  let size = 0;
  let characters = 0;
  let bold = 0;
  let horizontal = true;
  for (const item of line.items) {
    const weight = Math.max(1, item.text.trim().length);
    left = Math.min(left, item.x);
    right = Math.max(right, item.x + item.width);
    size += item.fontSize * weight;
    characters += weight;
    if (item.bold) bold += weight;
    if (Number.isFinite(item.angle) && Math.abs(item.angle ?? 0) > 0.1)
      horizontal = false;
  }
  return {
    left,
    right,
    fontSize: size / characters,
    bold: bold > characters / 2,
    horizontal,
  };
}

function makeLine(items: PositionedText[]): TextLine {
  let y = Infinity;
  let height = 0;
  for (const item of items) {
    y = Math.min(y, item.y);
    height = Math.max(height, item.height || item.fontSize);
  }
  return { items, y, height };
}

/** Coalesce adjacent font runs before considering a wide gap a cell boundary. */
function cellsFor(line: TextLine, pageWidth: number): TextLine[] {
  const cells: TextLine[] = [];
  let fragments: PositionedText[] = [];
  let right = -Infinity;
  let previousFont = 0;
  for (const item of line.items) {
    const minimum = Math.max(
      12,
      pageWidth * 0.02,
      Math.min(previousFont, item.fontSize) * 1.5,
    );
    if (fragments.length && item.x - right > minimum) {
      cells.push(makeLine(fragments));
      fragments = [];
    }
    fragments.push(item);
    right = Math.max(right, item.x + item.width);
    previousFont = item.fontSize;
  }
  if (fragments.length) cells.push(makeLine(fragments));
  return cells;
}

function nearRows(before: TextLine, after: TextLine): boolean {
  const gap = after.y - before.y;
  return (
    gap > 2 && gap <= Math.max(24, Math.max(before.height, after.height) * 2.5)
  );
}

function alignedCells(before: LineMetrics[], after: LineMetrics[]): boolean {
  if (before.length !== after.length) return false;
  for (let index = 0; index < before.length; index += 1) {
    const a = before[index];
    const b = after[index];
    const tolerance = Math.max(a.fontSize, b.fontSize) * 0.6;
    if (
      !a.horizontal ||
      !b.horizontal ||
      Math.min(Math.abs(a.left - b.left), Math.abs(a.right - b.right)) >
        tolerance
    )
      return false;
  }
  return true;
}

function numeric(cell: TextLine): boolean {
  const text = cell.items
    .map((item) => item.text)
    .join("")
    .trim()
    .replace(/\s+/g, "");
  // A deliberately narrow number vocabulary avoids treating prose with digits
  // (dates in sentences, numbered headings or product names) as table evidence.
  return /^(?:[¥￥$€£])?[+−-]?(?:\(\d[\d,.]*\)|\d[\d,.]*)(?:%|[¥￥$€£])?$/u.test(
    text,
  );
}

function hasNumericColumn(rows: TextLine[][]): boolean {
  for (let column = 0; column < rows[0].length; column += 1) {
    let count = 0;
    for (const row of rows) if (numeric(row[column])) count += 1;
    if (count >= 2 && count >= rows.length - 1) return true;
  }
  return false;
}

function continuesParagraph(
  before: TextLine,
  after: TextLine,
  a: LineMetrics,
  b: LineMetrics,
): boolean {
  const font = Math.min(a.fontSize, b.fontSize);
  const gap = after.y - before.y;
  return (
    a.horizontal &&
    b.horizontal &&
    a.bold === b.bold &&
    Math.max(a.fontSize, b.fontSize) <= font * 1.2 &&
    Math.abs(a.left - b.left) <= Math.max(3, font * 0.5) &&
    gap > 2 &&
    gap <= Math.max(before.height, after.height, font) * 1.9
  );
}

/**
 * Build conservative reflow blocks without changing source text or geometry.
 * Tables require at least three aligned rows and repeated numeric evidence.
 * Ambiguous layouts remain paragraphs, preserving their recovered reading order.
 */
export function getEditableBlocks(page: ConversionPage): FlowBlock[] {
  const lines = getTextLines(page);
  const cells = lines.map((line) => cellsFor(line, page.width));
  // A heavily fragmented header can be compared with thousands of rows. Cache
  // its measurements once so those comparisons cannot multiply fragment work.
  const lineMetrics = lines.map(metrics);
  const cellMetrics = cells.map((row) => row.map(metrics));
  const result: FlowBlock[] = [];
  let paragraph: FlowParagraph | undefined;
  let previousIndex = -1;
  const append = (line: TextLine, lineIndex: number, separate = false) => {
    const beginning = line.items
      .map((item) => item.text)
      .join("")
      .trimStart();
    const listItem =
      /^(?:[•●▪◦‣]|[-*]\s|(?:\d{1,4}|[A-Za-z])[.)、]\s|[（(](?:\d{1,4}|[一二三四五六七八九十]+)[）)]\s*)/u.test(
        beginning,
      );
    separate ||= listItem;
    const previous = paragraph?.lines[paragraph.lines.length - 1];
    if (
      !separate &&
      paragraph &&
      previous &&
      continuesParagraph(
        previous,
        line,
        lineMetrics[previousIndex],
        lineMetrics[lineIndex],
      )
    ) {
      paragraph.lines.push(line);
    } else {
      paragraph = { type: "paragraph", lines: [line] };
      result.push(paragraph);
    }
    previousIndex = lineIndex;
    if (separate) paragraph = undefined;
  };
  let index = 0;
  while (index < lines.length) {
    if (cells[index].length < 2 || cells[index].length > 6) {
      append(lines[index], index, cells[index].length > 1);
      index += 1;
      continue;
    }
    let end = index + 1;
    while (
      end < lines.length &&
      nearRows(lines[end - 1], lines[end]) &&
      alignedCells(cellMetrics[index], cellMetrics[end])
    )
      end += 1;
    const rows = cells.slice(index, end);
    if (rows.length >= 3 && hasNumericColumn(rows)) {
      result.push({ type: "table", rows });
      paragraph = undefined;
    } else {
      for (let row = index; row < end; row += 1) append(lines[row], row, true);
    }
    index = end;
  }
  return result;
}
