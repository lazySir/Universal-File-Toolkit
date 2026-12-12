import { describe, expect, it } from "vitest";
import { collectPdfTextStyles, matchPdfTextColors } from "./pdf-text-style";

const OPS = {
  save: 10,
  restore: 11,
  showText: 44,
  showSpacedText: 45,
  nextLineShowText: 46,
  nextLineSetSpacingShowText: 47,
  setFillGray: 57,
  setFillRGBColor: 59,
  setFillCMYKColor: 61,
  setFillColorN: 55,
  setFillTransparent: 94,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  beginGroup: 76,
  endGroup: 77,
};
const glyphs = (text: string) =>
  Array.from(text, (unicode) => ({
    unicode,
    fontChar: "wrong-font-character",
  }));

describe("PDF text fill styles", () => {
  it("does not leak fill colors from form XObjects or transparency groups", () => {
    const result = collectPdfTextStyles(
      {
        fnArray: [
          OPS.setFillRGBColor,
          OPS.paintFormXObjectBegin,
          OPS.setFillRGBColor,
          OPS.beginGroup,
          OPS.setFillRGBColor,
          OPS.showText,
          OPS.endGroup,
          OPS.showText,
          OPS.paintFormXObjectEnd,
          OPS.showText,
        ],
        argsArray: [
          ["#112233"],
          [],
          ["#445566"],
          [],
          ["#778899"],
          [glyphs("group")],
          [],
          [glyphs("form")],
          [],
          [glyphs("page")],
        ],
      },
      OPS,
    );
    expect(result).toEqual([
      { text: "group", color: "778899" },
      { text: "form", color: "445566" },
      { text: "page", color: "112233" },
    ]);
  });
  it("uses PDF.js hex colors and restores nested graphics fill state", () => {
    const result = collectPdfTextStyles(
      {
        fnArray: [
          OPS.showText,
          OPS.setFillRGBColor,
          OPS.showText,
          OPS.save,
          OPS.setFillRGBColor,
          OPS.showText,
          OPS.save,
          OPS.setFillGray,
          OPS.showText,
          OPS.restore,
          OPS.showText,
          OPS.restore,
          OPS.showText,
        ],
        argsArray: [
          [glyphs("Black")],
          ["#ab12ef"],
          [glyphs("Purple")],
          [],
          ["#ff0000"],
          [glyphs("Red")],
          [],
          [0.5],
          [glyphs("Gray")],
          [],
          [glyphs("Red again")],
          [],
          [glyphs("Purple again")],
        ],
      },
      OPS,
    );
    expect(result).toEqual([
      { text: "Black", color: "000000" },
      { text: "Purple", color: "AB12EF" },
      { text: "Red", color: "FF0000" },
      { text: "Gray", color: "808080" },
      { text: "Red again", color: "FF0000" },
      { text: "Purple again", color: "AB12EF" },
    ]);
  });

  it("reads legacy byte-array RGB and collects Unicode glyphs without numeric spacing or font codes", () => {
    const result = collectPdfTextStyles(
      {
        fnArray: [
          OPS.setFillRGBColor,
          OPS.showText,
          OPS.showSpacedText,
          OPS.nextLineShowText,
          OPS.nextLineSetSpacingShowText,
        ],
        argsArray: [
          [new Uint8ClampedArray([12, 34, 255])],
          [
            [
              ...glyphs("中"),
              -250,
              { fontChar: "private glyph" },
              ...glyphs("文"),
            ],
          ],
          [glyphs("spaced")],
          [glyphs("line")],
          [2, 3, glyphs("spacing")],
        ],
      },
      OPS,
    );
    expect(result).toEqual([
      { text: "中文", color: "0C22FF" },
      { text: "spaced", color: "0C22FF" },
      { text: "line", color: "0C22FF" },
      { text: "spacing", color: "0C22FF" },
    ]);
  });

  it("handles direct CMYK primaries and avoids carrying a color through unsupported pattern fills", () => {
    const result = collectPdfTextStyles(
      {
        fnArray: [
          OPS.setFillCMYKColor,
          OPS.showText,
          OPS.save,
          OPS.setFillColorN,
          OPS.showText,
          OPS.restore,
          OPS.showText,
          OPS.setFillTransparent,
          OPS.showText,
        ],
        argsArray: [
          [1, 0, 0, 0],
          [glyphs("Cyan")],
          [],
          ["Pattern"],
          [glyphs("Pattern")],
          [],
          [glyphs("Cyan again")],
          [],
          [glyphs("Transparent")],
        ],
      },
      OPS,
    );
    expect(result).toEqual([
      { text: "Cyan", color: "00FFFF" },
      { text: "Pattern", color: undefined },
      { text: "Cyan again", color: "00FFFF" },
      { text: "Transparent", color: undefined },
    ]);
  });
});

describe("PDF text color matching", () => {
  it("matches split or merged textContent fragments while normalizing whitespace and ligatures", () => {
    const colors = matchPdfTextColors(
      [
        { str: "Hello " },
        { str: "world" },
        { str: " " },
        { str: "office" },
        { str: "中文" },
      ],
      [
        { text: "Hello world", color: "FF0000" },
        { text: "ofﬁ", color: "0000FF" },
        { text: "ce", color: "0000FF" },
        { text: "中\n文", color: "00FF00" },
      ],
    );
    expect(colors).toEqual(["FF0000", "FF0000", undefined, "0000FF", "00FF00"]);
  });

  it("returns no guessed color for unmatched or mixed-color text and resumes monotonic matching", () => {
    const colors = matchPdfTextColors(
      [{ str: "missing" }, { str: "AB" }, { str: "tail" }],
      [
        { text: "A", color: "FF0000" },
        { text: "B", color: "0000FF" },
        { text: "tail", color: "008800" },
      ],
    );
    expect(colors).toEqual([undefined, undefined, "008800"]);
  });

  it("does not match repeated text ambiguously after an alignment gap or reuse earlier runs", () => {
    const colors = matchPdfTextColors(
      [
        { str: "repeat" },
        { str: "unique" },
        { str: "repeat" },
        { str: "unique" },
      ],
      [
        { text: "hidden", color: "000000" },
        { text: "repeat", color: "FF0000" },
        { text: "unique", color: "00FF00" },
        { text: "repeat", color: "0000FF" },
      ],
    );
    expect(colors).toEqual([undefined, "00FF00", "0000FF", undefined]);
  });
});
