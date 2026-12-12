import { describe, expect, it } from "vitest";
import { initialPdfMode, initialPdfOcrEnabled } from "./pdf-modes";

describe("PDF conversion entry points", () => {
  it.each([
    ["pdf-to-word", "pdf-to-word"],
    ["pdf-to-docx", "pdf-to-word"],
    ["pdf-to-text", "pdf-to-text"],
    ["pdf-ocr", "pdf-to-text"],
    ["pdf-to-images", "pdf-to-images"],
    ["images-to-pdf", "images-to-pdf"],
    ["pdf-reorder", "reorder"],
    ["pdf-watermark", "watermark"],
  ])("opens %s in the correct workspace", (route, mode) => {
    expect(initialPdfMode(route)).toBe(mode);
  });

  it("enables OCR only for the dedicated OCR entry and resets it for other routes", () => {
    expect(initialPdfOcrEnabled("pdf-ocr")).toBe(true);
    expect(initialPdfOcrEnabled("PDF-OCR")).toBe(true);
    expect(initialPdfOcrEnabled("pdf-to-text")).toBe(false);
    expect(initialPdfOcrEnabled("pdf-to-word")).toBe(false);
  });
});
