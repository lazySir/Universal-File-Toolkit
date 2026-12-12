import type { PositionedText } from "./word-document";

export interface TextLine {
  items: PositionedText[];
  y: number;
  height: number;
}

interface Row extends TextLine {
  position: number;
  runs: Run[];
}

interface Run {
  x: number;
  end: number;
  fontSize: number;
  horizontal: boolean;
}

const xmlInvalid =
  /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;

function line(items: PositionedText[]): TextLine {
  let y = Infinity;
  let height = 0;
  for (const item of items) {
    y = Math.min(y, item.y);
    height = Math.max(height, item.height || item.fontSize);
  }
  return { items, y, height };
}

function position(item: PositionedText): number {
  return Number.isFinite(item.baseline) ? item.baseline! : item.y;
}

function rowsFor(items: PositionedText[], width: number): Row[] {
  const rows: Row[] = [];
  for (const item of items) {
    const previous = rows[rows.length - 1];
    const anchor = position(item);
    if (
      previous &&
      Math.abs(previous.position - anchor) <=
        Math.max(
          2,
          Math.min(previous.height, item.height || item.fontSize) * 0.4,
        )
    ) {
      previous.items.push(item);
      previous.y = Math.min(previous.y, item.y);
      previous.height = Math.max(previous.height, item.height || item.fontSize);
    } else {
      rows.push({
        items: [item],
        y: item.y,
        height: item.height || item.fontSize,
        position: anchor,
        runs: [],
      });
    }
  }
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    for (const item of row.items) {
      const previous = row.runs[row.runs.length - 1];
      const horizontal =
        !Number.isFinite(item.angle) || Math.abs((item.angle ?? 0) % 180) < 10;
      if (
        previous &&
        horizontal === previous.horizontal &&
        item.x - previous.end <=
          Math.max(
            width * 0.02,
            Math.min(previous.fontSize, item.fontSize) * 1.5,
          )
      ) {
        previous.end = Math.max(previous.end, item.x + item.width);
        previous.fontSize = Math.max(previous.fontSize, item.fontSize);
      } else {
        row.runs.push({
          x: item.x,
          end: item.x + item.width,
          fontSize: item.fontSize,
          horizontal,
        });
      }
    }
  }
  return rows;
}

// Repeated compact cells are stronger table evidence than a wide gap alone.
// Coalescing font fragments into runs first keeps ordinary prose out of this test.
function matchingCells(before: Row, after: Row): boolean {
  const count = before.runs.length;
  if (count < 2 || count !== after.runs.length) return false;
  for (let index = 0; index < count; index += 1) {
    const a = before.runs[index];
    const b = after.runs[index];
    if (
      !a.horizontal ||
      !b.horizontal ||
      Math.min(Math.abs(a.x - b.x), Math.abs(a.end - b.end)) >
        Math.max(a.fontSize, b.fontSize) * 0.5
    )
      return false;
    const next = before.runs[index + 1];
    const previous = before.runs[index - 1];
    const spacing = next ? next.x - a.x : a.x - previous.x;
    const maximum =
      count === 2 && index === count - 1
        ? Math.max(a.fontSize, b.fontSize) * 4
        : spacing * 0.6;
    if (Math.max(a.end - a.x, b.end - b.x) > maximum) return false;
  }
  return true;
}

function splitsFor(rows: Row[], width: number): number[] {
  const runs = rows.flatMap((row) => row.runs.filter((run) => run.horizontal));
  if (runs.length < 4) return [];
  const sizes = runs.map((run) => run.end - run.x).sort((a, b) => a - b);
  const typicalWidth = sizes[Math.floor(sizes.length / 2)];
  const fonts = runs.map((run) => run.fontSize).sort((a, b) => a - b);
  const gapMinimum = Math.max(
    18,
    width * 0.025,
    fonts[Math.floor(fonts.length / 2)] * 1.25,
  );
  // Occasional lines that cross columns must not hide the gutters in the body.
  const maximumWidth = Math.min(
    width * 0.55,
    Math.max(typicalWidth * 1.5, gapMinimum),
  );
  const intervals = runs
    .filter((run) => run.end - run.x <= maximumWidth)
    .sort((a, b) => a.x - b.x || a.end - b.end);
  if (intervals.length < 4) return [];
  const gaps: { x: number; width: number }[] = [];
  let end = intervals[0].end;
  for (let index = 1; index < intervals.length; index += 1) {
    const run = intervals[index];
    if (run.x - end >= gapMinimum)
      gaps.push({ x: (end + run.x) / 2, width: run.x - end });
    end = Math.max(end, run.end);
  }
  // More than three horizontal clusters is ambiguous; retain the row order.
  if (!gaps.length || gaps.length > 2) return [];
  const splits = gaps.map((gap) => gap.x);
  const evidence = Array.from({ length: splits.length + 1 }, () => ({
    rows: new Set<number>(),
    top: Infinity,
    bottom: -Infinity,
  }));
  rows.forEach((row, rowIndex) => {
    for (const run of row.runs) {
      if (
        !run.horizontal ||
        splits.some((split) => run.x < split && run.end > split)
      )
        continue;
      const column = splits.filter((split) => run.x >= split).length;
      const entry = evidence[column];
      entry.rows.add(rowIndex);
      entry.top = Math.min(entry.top, row.y);
      entry.bottom = Math.max(entry.bottom, row.y + row.height);
    }
  });
  if (evidence.some((column) => column.rows.size < 2)) return [];
  for (let index = 1; index < evidence.length; index += 1) {
    if (
      Math.max(evidence[index - 1].top, evidence[index].top) >
      Math.min(evidence[index - 1].bottom, evidence[index].bottom)
    )
      return [];
  }
  return splits;
}

function orderBand(rows: Row[], width: number): TextLine[] {
  if (!rows.length) return [];
  const splits = splitsFor(rows, width);
  if (!splits.length) return rows.map((row) => line(row.items));
  const ordered: TextLine[] = [];
  let band: Row[] = [];
  const flush = () => {
    const columns = Array.from(
      { length: splits.length + 1 },
      () => [] as TextLine[],
    );
    let rtl = 0;
    let count = 0;
    for (const row of band) {
      const items = columns.map(() => [] as PositionedText[]);
      for (const item of row.items) {
        items[splits.filter((split) => item.x >= split).length].push(item);
        count += 1;
        if (item.direction === "rtl") rtl += 1;
      }
      items.forEach((value, index) => {
        if (value.length) columns[index].push(line(value));
      });
    }
    if (rtl > count / 2) columns.reverse();
    for (const column of columns) for (const row of column) ordered.push(row);
    band = [];
  };
  for (const row of rows) {
    if (
      row.runs.some((run) =>
        splits.some(
          (split) => run.horizontal && run.x < split && run.end > split,
        ),
      )
    ) {
      flush();
      ordered.push(line(row.items));
    } else band.push(row);
  }
  flush();
  return ordered;
}

/** Reconstruct up to three conservative text columns in O(n log n) time. */
export function getTextLines(page: {
  width: number;
  items: PositionedText[];
}): TextLine[] {
  const items = page.items
    .filter(
      (item) =>
        typeof item.text === "string" &&
        [item.x, item.y, item.width, item.height, item.fontSize].every(
          Number.isFinite,
        ) &&
        Number.isFinite(item.x + item.width) &&
        item.width >= 0 &&
        item.height >= 0 &&
        item.fontSize > 0,
    )
    .map((item) => ({
      ...item,
      text: item.text.replace(xmlInvalid, "").replace(/[\r\n]+/g, " "),
    }))
    .filter((item) => item.text.trim())
    .sort((a, b) => position(a) - position(b) || a.x - b.x);
  const width =
    Number.isFinite(page.width) && page.width > 0 ? page.width : 612;
  const rows = rowsFor(items, width);
  const tableRows = new Set<Row>();
  for (let index = 1; index < rows.length; index += 1) {
    if (matchingCells(rows[index - 1], rows[index])) {
      tableRows.add(rows[index - 1]);
      tableRows.add(rows[index]);
    }
  }
  const result: TextLine[] = [];
  let band: Row[] = [];
  const flush = () => {
    for (const row of orderBand(band, width)) result.push(row);
    band = [];
  };
  for (const row of rows) {
    if (
      tableRows.has(row) ||
      row.runs.some((run) => run.horizontal && run.end - run.x > width * 0.55)
    ) {
      flush();
      result.push(line(row.items));
    } else band.push(row);
  }
  flush();
  return result;
}
