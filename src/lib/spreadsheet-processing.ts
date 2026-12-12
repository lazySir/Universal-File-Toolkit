import * as XLSX from "xlsx";
import { Unzip, zipSync } from "fflate";
import {
  normalizeJsonRecords,
  safeArchivePart,
  serializeCsv,
  uniqueColumnNames,
} from "./spreadsheets";

export interface SpreadsheetOutput {
  name: string;
  data: Uint8Array;
  type: string;
}
const MAX_CELLS = 1_000_000;
const MAX_ROWS = 100_000;
const MAX_SHEETS = 100;
const MAX_ARCHIVE_ENTRIES = 2000;
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
const EXCEL_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const asBytes = (data: ArrayBuffer | Uint8Array) =>
  data instanceof Uint8Array ? data : new Uint8Array(data);

// Inspect ZIP metadata before SheetJS inflates OOXML into memory. No entries are started.
function validateArchive(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return;
  let entries = 0;
  let expandedBytes = 0;
  const unzip = new Unzip((file) => {
    entries += 1;
    const size = file.originalSize;
    if (size === undefined)
      throw new Error("ZIP entries without declared sizes are not supported.");
    expandedBytes += size;
    if (
      entries > MAX_ARCHIVE_ENTRIES ||
      expandedBytes > MAX_ARCHIVE_BYTES ||
      size > MAX_ARCHIVE_BYTES
    ) {
      throw new Error(
        "The workbook exceeds the archive expansion limit (128 MB / 2000 entries).",
      );
    }
  });
  unzip.push(bytes, true);
}

export function assertWorkbookLimits(workbook: XLSX.WorkBook) {
  if (!workbook.SheetNames.length)
    throw new Error("The workbook does not contain a readable worksheet.");
  if (workbook.SheetNames.length > MAX_SHEETS)
    throw new Error("The workbook exceeds the 100 worksheet limit.");
  let cells = 0;
  for (const name of workbook.SheetNames) {
    const reference = workbook.Sheets[name]?.["!ref"];
    if (!reference) continue;
    const range = XLSX.utils.decode_range(reference);
    const rows = range.e.r - range.s.r + 1;
    const columns = range.e.c - range.s.c + 1;
    cells += rows * columns;
    if (rows > MAX_ROWS || cells > MAX_CELLS) {
      throw new Error(
        "The workbook exceeds the processing limit (100,000 rows / 1,000,000 cells).",
      );
    }
  }
}

function sheetRows(workbook: XLSX.WorkBook): unknown[][] {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet)
    throw new Error("The workbook does not contain a readable worksheet.");
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: true,
  });
}

function encodeWorkbook(workbook: XLSX.WorkBook) {
  return asBytes(XLSX.write(workbook, { type: "array", bookType: "xlsx" }));
}

export function processSpreadsheet(
  action: string,
  name: string,
  data: ArrayBuffer | string,
): SpreadsheetOutput[] {
  const base = safeArchivePart(name.replace(/\.[^.]+$/, ""));
  if (action === "json-excel") {
    const rows = normalizeJsonRecords(JSON.parse(String(data)));
    const columns = new Set(rows.flatMap((row) => Object.keys(row))).size;
    if (rows.length > MAX_ROWS || rows.length * columns > MAX_CELLS)
      throw new Error("The JSON data exceeds the processing limit.");
    if (
      rows.some((row) =>
        Object.values(row).some(
          (value) => value !== null && typeof value === "object",
        ),
      )
    ) {
      throw new Error(
        "Nested JSON objects and arrays are not supported. Use flat records.",
      );
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows),
      "Data",
    );
    return [
      {
        name: `${base}.xlsx`,
        data: encodeWorkbook(workbook),
        type: EXCEL_MIME,
      },
    ];
  }

  if (typeof data !== "string") validateArchive(data);
  const workbook = XLSX.read(data, {
    type: typeof data === "string" ? "string" : "array",
    cellDates: false,
    raw: typeof data === "string",
    dense: true,
  });
  assertWorkbookLimits(workbook);
  if (action === "csv-excel") {
    return [
      {
        name: `${base}.xlsx`,
        data: encodeWorkbook(workbook),
        type: EXCEL_MIME,
      },
    ];
  }
  if (action === "excel-csv") {
    return [
      {
        name: `${base}.csv`,
        data: new TextEncoder().encode(
          "\ufeff" + serializeCsv(sheetRows(workbook)),
        ),
        type: "text/csv;charset=utf-8",
      },
    ];
  }
  if (action === "excel-json") {
    const rows = sheetRows(workbook);
    const headers = uniqueColumnNames(rows.shift() ?? []);
    const records = rows.map((row) =>
      Object.fromEntries(
        headers.map((header, index) => [header, row[index] ?? ""]),
      ),
    );
    return [
      {
        name: `${base}.json`,
        data: new TextEncoder().encode(JSON.stringify(records, null, 2)),
        type: "application/json;charset=utf-8",
      },
    ];
  }
  if (action === "sheet-split") {
    const archive: Record<string, Uint8Array> = {};
    const used = new Set<string>();
    let totalBytes = 0;
    for (const sheetName of workbook.SheetNames) {
      const single = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        single,
        workbook.Sheets[sheetName],
        sheetName.slice(0, 31) || "Sheet",
      );
      const bytes = encodeWorkbook(single);
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_ARCHIVE_BYTES)
        throw new Error(
          "The exported worksheets exceed the 128 MB output limit.",
        );
      const stem = `${base}_${safeArchivePart(sheetName)}`;
      let archiveName = `${stem}.xlsx`;
      let suffix = 2;
      while (used.has(archiveName.toLowerCase()))
        archiveName = `${stem}_${suffix++}.xlsx`;
      used.add(archiveName.toLowerCase());
      archive[archiveName] = bytes;
    }
    return [
      {
        name: `${base}_sheets.zip`,
        data: zipSync(archive),
        type: "application/zip",
      },
    ];
  }
  throw new Error(`Unsupported spreadsheet operation: ${action}`);
}
