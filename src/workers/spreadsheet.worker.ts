/// <reference lib="webworker" />
import * as XLSX from "xlsx";
import { zipSync } from "fflate";
import {
  normalizeJsonRecords,
  safeArchivePart,
  serializeCsv,
} from "../lib/spreadsheets";

type Request = {
  id: number;
  action: string;
  name: string;
  data: ArrayBuffer | string;
};
type ResultFile = { name: string; data: Uint8Array; type: string };
const asBytes = (data: ArrayBuffer | Uint8Array) =>
  data instanceof Uint8Array ? data : new Uint8Array(data);

function sheetRows(
  workbook: XLSX.WorkBook,
  sheetName = workbook.SheetNames[0],
) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet)
    throw new Error("The workbook does not contain a readable worksheet.");
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: "",
  });
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, action, name, data } = event.data;
  try {
    let files: ResultFile[] = [];
    if (action === "json-excel") {
      const value: unknown = JSON.parse(String(data));
      const rows = normalizeJsonRecords(value);
      const sheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "Data");
      files = [
        {
          name: name.replace(/\.[^.]+$/, "") + ".xlsx",
          data: asBytes(
            XLSX.write(workbook, { type: "array", bookType: "xlsx" }),
          ),
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      ];
    } else {
      const workbook = XLSX.read(data, {
        type: typeof data === "string" ? "string" : "array",
        cellDates: true,
        dense: true,
      });
      if (action === "csv-excel") {
        const output = asBytes(
          XLSX.write(workbook, { type: "array", bookType: "xlsx" }),
        );
        files = [
          {
            name: name.replace(/\.[^.]+$/, "") + ".xlsx",
            data: output,
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          },
        ];
      } else if (action === "excel-csv") {
        const rows = sheetRows(workbook);
        files = [
          {
            name: name.replace(/\.[^.]+$/, "") + ".csv",
            data: new TextEncoder().encode(serializeCsv(rows)),
            type: "text/csv;charset=utf-8",
          },
        ];
      } else if (action === "excel-json") {
        const rows = sheetRows(workbook);
        const headers = (rows.shift() ?? []).map((value, index) =>
          String(value || `Column ${index + 1}`),
        );
        const json = rows.map((row) =>
          Object.fromEntries(
            headers.map((header, index) => [header, row[index] ?? ""]),
          ),
        );
        files = [
          {
            name: name.replace(/\.[^.]+$/, "") + ".json",
            data: new TextEncoder().encode(JSON.stringify(json, null, 2)),
            type: "application/json;charset=utf-8",
          },
        ];
      } else if (action === "sheet-split") {
        const archive: Record<string, Uint8Array> = {};
        const base = name.replace(/\.[^.]+$/, "");
        for (const sheetName of workbook.SheetNames) {
          const single = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(
            single,
            workbook.Sheets[sheetName],
            sheetName.slice(0, 31) || "Sheet",
          );
          const bytes = asBytes(
            XLSX.write(single, { type: "array", bookType: "xlsx" }),
          );
          const safeSheet = safeArchivePart(sheetName);
          archive[`${base}_${safeSheet}.xlsx`] = new Uint8Array(bytes);
        }
        files = [
          {
            name: `${base}_sheets.zip`,
            data: zipSync(archive),
            type: "application/zip",
          },
        ];
      } else {
        throw new Error(`Unsupported spreadsheet operation: ${action}`);
      }
    }
    const out = files.map((file) => ({
      ...file,
      data: bytesToArrayBuffer(file.data),
    }));
    const transfers = out.map((file) => file.data);
    self.postMessage({ id, ok: true, files: out }, transfers);
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error:
        error instanceof Error ? error.message : "Unable to process this file.",
    });
  }
};
