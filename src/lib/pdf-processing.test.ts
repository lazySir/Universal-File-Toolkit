import { describe, expect, it } from "vitest";
import { parsePageGroups } from "./pdf-processing";

describe("PDF page range parsing", () => {
  it("expands individual pages and ranges to zero-based indexes", () => {
    expect(parsePageGroups("1-3, 5", 5)).toEqual([[0, 1, 2], [4]]);
  });

  it("rejects empty, malformed, reversed, and out-of-range input", () => {
    expect(() => parsePageGroups("", 5)).toThrow(/Enter one or more/);
    expect(() => parsePageGroups("1-x", 5)).toThrow(/Invalid page range/);
    expect(() => parsePageGroups("4-2", 5)).toThrow(/between 1 and 5/);
    expect(() => parsePageGroups("1, 6", 5)).toThrow(/between 1 and 5/);
  });
});
