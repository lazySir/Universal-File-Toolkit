import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { unzipSync } from "fflate";
import {
  assertWorkbookLimits,
  processSpreadsheet,
} from "./spreadsheet-processing";

function workbookBytes(rows: unknown[][], secondRows?: unknown[][]) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "Data");
  if (secondRows)
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet(secondRows),
      "Other",
    );
  return XLSX.write(workbook, {
    type: "array",
    bookType: "xlsx",
  }) as ArrayBuffer;
}

describe("spreadsheet file processing", () => {
  it("preserves CSV leading zeros and date-looking text as text in Excel", () => {
    const [output] = processSpreadsheet(
      "csv-excel",
      "source.csv",
      "code,date,large\r\n00123,01/02/2026,12345678901234567890",
    );
    const workbook = XLSX.read(output.data, { type: "array" });
    expect(workbook.Sheets.Sheet1.A2).toMatchObject({ t: "s", v: "00123" });
    expect(workbook.Sheets.Sheet1.B2).toMatchObject({
      t: "s",
      v: "01/02/2026",
    });
    expect(workbook.Sheets.Sheet1.C2.v).toBe("12345678901234567890");
  });

  it("retains every column when JSON headers are duplicate, blank, or zero", () => {
    const bytes = workbookBytes([
      ["Name", "Name", "Name_2", "", 0],
      ["a", "b", "c", "d", "e"],
    ]);
    const [output] = processSpreadsheet("excel-json", "source.xlsx", bytes);
    const value = JSON.parse(new TextDecoder().decode(output.data));
    expect(Object.values(value[0])).toHaveLength(5);
    expect(Object.values(value[0])).toEqual(["e", "a", "b", "c", "d"]);
    expect(value[0]["0"]).toBe("e");
  });

  it("exports displayed values and protects formula-like CSV text", () => {
    const bytes = workbookBytes([
      ["code", "formula"],
      ["00123", '=HYPERLINK("https://invalid.example")'],
    ]);
    const [output] = processSpreadsheet("excel-csv", "source.xlsx", bytes);
    const text = new TextDecoder().decode(output.data);
    expect(text).toContain("00123");
    expect(text).toContain("'=HYPERLINK");
  });

  it("exports Chinese CSV with a UTF-8 BOM so Excel detects its encoding", () => {
    const bytes = workbookBytes([
      ["姓名", "编号"],
      ["张三", "00123"],
    ]);
    const [output] = processSpreadsheet("excel-csv", "中文.xlsx", bytes);
    expect(Array.from(output.data.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(output.data)).toBe(
      '"姓名","编号"\r\n"张三","00123"',
    );
  });

  it("round trips JSON strings, booleans, numbers, and blank values through XLSX", () => {
    const [output] = processSpreadsheet(
      "json-excel",
      "source.json",
      JSON.stringify([{ code: "00123", active: true, count: 7, empty: null }]),
    );
    const workbook = XLSX.read(output.data, { type: "array" });
    expect(workbook.Sheets.Data.A2).toMatchObject({ t: "s", v: "00123" });
    expect(workbook.Sheets.Data.B2).toMatchObject({ t: "b", v: true });
    expect(workbook.Sheets.Data.C2).toMatchObject({ t: "n", v: 7 });
  });

  it("creates a valid workbook for each split worksheet without unsafe ZIP paths", () => {
    const bytes = workbookBytes([["first"], ["value"]], [["second"], [2]]);
    const [output] = processSpreadsheet("sheet-split", "../source.xlsx", bytes);
    const files = unzipSync(output.data);
    expect(Object.keys(files)).toHaveLength(2);
    for (const [name, content] of Object.entries(files)) {
      expect(name).not.toMatch(/[\\/]/);
      expect(XLSX.read(content, { type: "array" }).SheetNames).toHaveLength(1);
    }
  });

  it("rejects unsupported nested JSON values rather than silently dropping them", () => {
    expect(() =>
      processSpreadsheet("json-excel", "source.json", '[{"nested":{"id":1}}]'),
    ).toThrow(/nested/i);
  });

  it("rejects excessive worksheet dimensions before materializing rows", () => {
    const bytes = workbookBytes([["header"]]);
    const workbook = XLSX.read(bytes, { type: "array" });
    workbook.Sheets.Data["!ref"] = "A1:XFD1048576";
    expect(() => assertWorkbookLimits(workbook)).toThrow(/limit/i);
  });
});
