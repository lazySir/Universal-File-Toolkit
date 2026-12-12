import type { PdfOperation } from "./pdf-types";

export type PdfMode =
  PdfOperation | "preview" | "pdf-to-images" | "pdf-to-word" | "pdf-to-text";

export function initialPdfMode(value: string): PdfMode {
  const slug = value.toLowerCase().replace(/^pdf-/, "").replace(/-/g, "");
  const map: Record<string, PdfMode> = {
    merge: "merge",
    split: "split",
    extract: "extract",
    delete: "delete",
    deletepages: "delete",
    rotate: "rotate",
    watermark: "watermark",
    reorder: "reorder",
    preview: "preview",
    toword: "pdf-to-word",
    todocx: "pdf-to-word",
    totext: "pdf-to-text",
    ocr: "pdf-to-text",
    toimage: "pdf-to-images",
    toimages: "pdf-to-images",
    pdfimages: "pdf-to-images",
    imagestopdf: "images-to-pdf",
    imagetopdf: "images-to-pdf",
  };
  return map[slug] ?? "merge";
}

export function initialPdfOcrEnabled(value: string): boolean {
  return value.toLowerCase() === "pdf-ocr";
}
