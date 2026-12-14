import type { FlowCell, FlowTable } from "./document-layout";
import { MAX_PDF_RULES, type PdfRule } from "./pdf-rules";
import { getTextLines } from "./text-layout";
import type { ConversionPage, PositionedText } from "./word-document";

// Distances are in displayed PDF points. Word emits small gaps at junctions.
const SNAP = 0.75;
const MAX_CELLS = 1024;

function joinedRules(rules: PdfRule[], vertical: boolean) {
  const sorted = rules
    .filter((edge) => edge.vertical === vertical)
    .sort((a, b) => a.at - b.at);
  const joined: PdfRule[] = [];
  for (let i = 0; i < sorted.length;) {
    const at = sorted[i].at;
    let end = i + 1;
    while (end < sorted.length && sorted[end].at - at <= SNAP) end++;
    const group = sorted.slice(i, end).sort((a, b) => a.start - b.start);
    let current: PdfRule | undefined;
    for (const edge of group) {
      if (current && edge.start - current.end <= SNAP)
        current.end = Math.max(current.end, edge.end);
      else {
        current = { ...edge, at };
        joined.push(current);
      }
    }
    i = end;
  }
  return joined;
}

/** Connect crossing rules before looking for cells, so two separate tables
 * can share the same x coordinates without being treated as one grid. */
function components(rules: PdfRule[]): PdfRule[][] {
  const horizontal = joinedRules(rules, false),
    vertical = joinedRules(rules, true);
  const seen = new Set<PdfRule>();
  const groups: PdfRule[][] = [];
  for (const start of horizontal) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const edge of group) {
      for (const cross of edge.vertical ? horizontal : vertical) {
        if (cross.at > edge.end + SNAP) break;
        if (
          cross.at < edge.start - SNAP ||
          seen.has(cross) ||
          cross.start > edge.at + SNAP ||
          cross.end < edge.at - SNAP
        )
          continue;
        seen.add(cross);
        group.push(cross);
      }
    }
    if (group.length >= 6) groups.push(group);
  }
  return groups;
}

function coordinates(edges: PdfRule[]) {
  return [...new Set(edges.map((edge) => edge.at))].sort((a, b) => a - b);
}

/** A divider must be present for a whole interval or absent for all of it.
 * A dangling endpoint inside a cell is a damaged line, not a merge. */
function walls(edges: PdfRule[], fixed: number[], along: number[]) {
  const result = fixed.map(() => Array<boolean>(along.length - 1).fill(false));
  for (const edge of edges) {
    const start = along.findIndex(
      (value) => Math.abs(value - edge.start) <= SNAP,
    );
    const end = along.findIndex((value) => Math.abs(value - edge.end) <= SNAP);
    if (start < 0 || end <= start) return;
    result[fixed.indexOf(edge.at)].fill(true, start, end);
  }
  if (result[0].includes(false) || result[result.length - 1].includes(false))
    return;
  return result;
}

interface Cell {
  row: number;
  column: number;
  endRow: number;
  endColumn: number;
  items: PositionedText[];
}

function gridFor(edges: PdfRule[], page: ConversionPage) {
  const horizontal = edges.filter((e) => !e.vertical),
    vertical = edges.filter((e) => e.vertical);
  const xs = coordinates(vertical),
    ys = coordinates(horizontal);
  const n = xs.length - 1,
    m = ys.length - 1;
  if (
    n < 2 ||
    n > 24 ||
    m < 2 ||
    m > 200 ||
    n * m > MAX_CELLS ||
    xs[0] < 0 ||
    ys[0] < 0 ||
    xs[n] > page.width ||
    ys[m] > page.height ||
    xs.some((x, i) => i > 0 && x - xs[i - 1] < 10) ||
    ys.some((y, i) => i > 0 && y - ys[i - 1] < 6)
  )
    return;
  const h = walls(horizontal, ys, xs),
    v = walls(vertical, xs, ys);
  if (!h || !v) return;
  const cells: Cell[] = [];
  const slots = Array.from({ length: m }, () => Array<Cell>(n));
  for (let row = 0; row < m; row++)
    for (let column = 0; column < n; column++) {
      if (slots[row][column]) continue;
      let endRow = row + 1,
        endColumn = column + 1;
      while (!h[endRow][column]) endRow++;
      while (!v[endColumn][row]) endColumn++;
      const cell: Cell = { row, column, endRow, endColumn, items: [] };
      // All outer sides must close and every interior seam must be open.
      // Reject L-shaped unions and inconsistent spans instead of guessing.
      for (let r = row; r < endRow; r++)
        for (let c = column; c < endColumn; c++) {
          if (
            slots[r][c] ||
            h[r][c] !== (r === row) ||
            h[r + 1][c] !== (r + 1 === endRow) ||
            v[c][r] !== (c === column) ||
            v[c + 1][r] !== (c + 1 === endColumn)
          )
            return;
          slots[r][c] = cell;
        }
      cells.push(cell);
    }
  return { xs, ys, cells, slots, top: ys[0], bottom: ys[m] };
}

type Grid = NonNullable<ReturnType<typeof gridFor>>;
type RuledTable = Required<FlowTable>;

function assignText(grid: Grid, page: ConversionPage): RuledTable | undefined {
  const { xs, ys, top, bottom, cells, slots } = grid;
  if (page.pictures?.some((p) => p.y < bottom && p.y + p.height > top)) return;
  for (const item of page.items) {
    if (!item.text.trim() || item.y >= bottom || item.y + item.height <= top)
      continue;
    // This grid must occupy its own reading band. Never pull adjacent prose,
    // rotated labels or text straddling a separator into a neighboring cell.
    if (
      item.angle ||
      item.width <= 0 ||
      item.height <= 0 ||
      ![item.x, item.y, item.width, item.height, item.fontSize].every(
        Number.isFinite,
      ) ||
      item.fontSize <= 0
    )
      return;
    const col = xs.findIndex((x) => x > item.x + item.width / 2) - 1;
    const row = ys.findIndex((y) => y > item.y + item.height / 2) - 1;
    const cell = slots[row]?.[col];
    if (
      !cell ||
      item.x < xs[cell.column] - SNAP ||
      item.x + item.width > xs[cell.endColumn] + SNAP ||
      item.y < ys[cell.row] - SNAP ||
      item.y + item.height > ys[cell.endRow] + SNAP
    )
      return;
    cell.items.push(item);
  }
  const populated = cells.filter((cell) => cell.items.length);
  if (
    populated.length < 3 ||
    populated.length * 4 < slots.length * (xs.length - 1) ||
    new Set(populated.map((cell) => cell.row)).size < 2 ||
    new Set(populated.map((cell) => cell.column)).size < 2
  )
    return;
  const rows: FlowCell[][] = slots.map(() => []);
  for (let r = 0; r < slots.length; r++) {
    for (let c = 0; c < slots[r].length;) {
      const cell = slots[r][c];
      const first = cell.row === r;
      const lines = first
        ? getTextLines({ items: cell.items, width: xs[cell.endColumn] - xs[c] })
        : [];
      rows[r].push({
        lines,
        span: cell.endColumn - c,
        merge: !first
          ? "continue"
          : cell.endRow > r + 1
            ? "restart"
            : undefined,
      });
      c = cell.endColumn;
    }
  }
  return { type: "table", rows, grid: { xs, top, bottom } };
}

export function ruledTables(page: ConversionPage) {
  const rules = page.rules;
  if (
    !rules ||
    rules.length < 6 ||
    rules.length > MAX_PDF_RULES ||
    rules.some(
      (e) => ![e.at, e.start, e.end].every(Number.isFinite) || e.start >= e.end,
    )
  )
    return [];
  const grids = components(rules)
    .map((edges) => gridFor(edges, page))
    .filter((g): g is Grid => !!g)
    .sort((a, b) => a.top - b.top);
  if (
    grids.length > 16 ||
    grids.reduce((n, g) => n + g.slots.length * (g.xs.length - 1), 0) >
      MAX_CELLS
  )
    return [];
  const tables: RuledTable[] = [];
  for (const grid of grids) {
    if (
      grids.some(
        (other) =>
          other !== grid && other.top < grid.bottom && other.bottom > grid.top,
      )
    )
      continue;
    const table = assignText(grid, page);
    if (table) tables.push(table);
  }
  return tables;
}
