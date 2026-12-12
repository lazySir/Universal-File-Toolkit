import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { decodeCsvInput } from "./csv-encoding";
import { processSpreadsheet } from "./spreadsheet-processing";

describe("CSV input encoding", () => {
  it("preserves UTF-8 Chinese headers and leading-zero text in converted Excel", () => {
    const text = decodeCsvInput(
      new TextEncoder().encode("\ufeff姓名,编号\r\n张三,00123").buffer,
    );
    const [output] = processSpreadsheet("csv-excel", "中文.csv", text);
    const workbook = XLSX.read(output.data, { type: "array" });
    expect(workbook.Sheets.Sheet1.A1.v).toBe("姓名");
    expect(workbook.Sheets.Sheet1.A2.v).toBe("张三");
    expect(workbook.Sheets.Sheet1.B2).toMatchObject({ t: "s", v: "00123" });
  });

  it("decodes GB18030 Chinese CSV before preserving text cells in Excel", () => {
    // GB18030 bytes for 名称,code CRLF 上海,00123.
    const bytes = new Uint8Array([
      0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0x63, 0x6f, 0x64, 0x65, 0x0d, 0x0a, 0xc9,
      0xcf, 0xba, 0xa3, 0x2c, 0x30, 0x30, 0x31, 0x32, 0x33,
    ]);
    const text = decodeCsvInput(bytes.buffer, "gb18030");
    const [output] = processSpreadsheet("csv-excel", "中文.csv", text);
    const workbook = XLSX.read(output.data, { type: "array" });
    expect(workbook.Sheets.Sheet1.A1.v).toBe("名称");
    expect(workbook.Sheets.Sheet1.A2.v).toBe("上海");
    expect(workbook.Sheets.Sheet1.B2.v).toBe("00123");
  });

  it("rejects invalid UTF-8 with Chinese guidance instead of silently corrupting cells", () => {
    expect(() =>
      decodeCsvInput(new Uint8Array([0xc3, 0xfb]).buffer, "utf-8", "zh"),
    ).toThrow(/UTF-8.*GB18030/);
  });

  it("rejects truncated GB18030 input with English guidance", () => {
    expect(() =>
      decodeCsvInput(new Uint8Array([0x81]).buffer, "gb18030", "en"),
    ).toThrow(/GB18030.*encoding/i);
  });
});
