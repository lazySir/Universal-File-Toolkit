import { describe, expect, it } from "vitest";
import {
  csvCell,
  normalizeJsonRecords,
  safeArchivePart,
  serializeCsv,
} from "./spreadsheets";

describe("spreadsheet safety helpers", () => {
  it("quotes CSV cells and escapes embedded quotes", () => {
    expect(csvCell('two, \"words\"')).toBe('\"two, \"\"words\"\"\"');
  });

  it("prefixes formula-like cells but leaves negative numbers intact", () => {
    expect(csvCell("=1+1")).toBe('"\'=1+1"');
    expect(csvCell("  @SUM(A1:A2)")).toBe('"  \'@SUM(A1:A2)"');
    expect(csvCell("-42.5")).toBe('"-42.5"');
    expect(csvCell("-1+2")).toBe('"\'-1+2"');
  });

  it("serializes rows without losing quoted commas or newlines", () => {
    expect(
      serializeCsv([
        ["name", "value"],
        ["a,b", "line\nnext"],
      ]),
    ).toBe('\"name\",\"value\"\r\n\"a,b\",\"line\nnext\"');
  });

  it("accepts only object records when converting JSON to a workbook", () => {
    expect(normalizeJsonRecords({ id: 2 })).toEqual([{ id: 2 }]);
    expect(normalizeJsonRecords([{ id: 2 }, { id: 3 }])).toHaveLength(2);
    expect(() => normalizeJsonRecords([1, 2])).toThrow(/array of objects/);
    expect(() => normalizeJsonRecords(null)).toThrow(/array of objects/);
  });

  it("makes worksheet names safe for ZIP paths", () => {
    expect(safeArchivePart("../Payroll:2026")).toBe(".._Payroll_2026");
    expect(safeArchivePart("")).toBe("sheet");
  });
});
