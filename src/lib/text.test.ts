import { describe, expect, it } from "vitest";
import {
  decodeBase64,
  decodeUrl,
  deduplicateLines,
  diffLines,
  encodeBase64,
  encodeUrl,
  formatJson,
} from "./text";

describe("text tools", () => {
  it("formats and minifies valid JSON while rejecting malformed input", () => {
    expect(formatJson('{"a":1}')).toContain('"a": 1');
    expect(formatJson('{"a": 1}', true)).toBe('{"a":1}');
    expect(() => formatJson("{broken")).toThrow();
  });

  it("round-trips Unicode text through Base64", () => {
    const input = "你好, café 🌱";
    expect(decodeBase64(encodeBase64(input))).toBe(input);
  });

  it("round-trips URL component text", () => {
    const input = "a value & 中文";
    expect(decodeUrl(encodeUrl(input))).toBe(input);
  });

  it("removes repeated lines without changing first-seen order", () => {
    const input = [" pear", "apple", "pear", " apple"].join(
      String.fromCharCode(10),
    );
    const expected = [" pear", "apple"].join(String.fromCharCode(10));
    expect(deduplicateLines(input, true)).toBe(expected);
  });

  it("marks inserted and removed lines in a diff", () => {
    const newline = String.fromCharCode(10);
    expect(
      diffLines(
        ["one", "two", "three"].join(newline),
        ["one", "new", "three"].join(newline),
      ),
    ).toEqual([
      { type: "same", text: "one" },
      { type: "removed", text: "two" },
      { type: "added", text: "new" },
      { type: "same", text: "three" },
    ]);
  });
});
