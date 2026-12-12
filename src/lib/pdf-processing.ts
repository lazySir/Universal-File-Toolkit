import type { PDFDocument } from "pdf-lib";
import type { PdfOperation, PdfWorkerOutput } from "./pdf-types";
import { validatePdfPageCount } from "./pdf-runtime";

export function parsePageGroups(value: string, pageCount: number): number[][] {
  validatePdfPageCount(pageCount, "document");
  if (value.length > 10_000) throw new Error("The page selection is too long.");
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0)
    throw new Error(
      "Enter one or more page numbers or ranges, such as 1-3, 5.",
    );
  if (parts.length > 1000)
    throw new Error("Select no more than 1000 page ranges.");
  let totalPages = 0;
  return parts.map((part) => {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!match) throw new Error("Invalid page range: " + part);
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > pageCount) {
      throw new Error("Pages must be between 1 and " + pageCount + ".");
    }
    totalPages += end - start + 1;
    if (totalPages > 1000)
      throw new Error("Select no more than 1000 pages in one task.");
    return Array.from(
      { length: end - start + 1 },
      (_, index) => start + index - 1,
    );
  });
}

function toOutput(name: string, bytes: Uint8Array): PdfWorkerOutput {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return { name, mimeType: "application/pdf", buffer: copy.buffer };
}

function fileStem(name: string): string {
  return (
    name
      .replace(/\.pdf$/i, "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .slice(0, 120) || "document"
  );
}

export async function processPdf(
  operation: PdfOperation,
  files: File[],
  options: {
    ranges?: string;
    angle?: number;
    order?: string;
    imageBytes?: ArrayBuffer[];
  },
  onProgress: (progress: number, message: string) => void,
): Promise<PdfWorkerOutput[]> {
  const { PDFDocument, degrees } = await import("pdf-lib");
  const outputs: PdfWorkerOutput[] = [];
  const load = async (file: File) => {
    const document = await PDFDocument.load(await file.arrayBuffer(), {
      ignoreEncryption: false,
    });
    validatePdfPageCount(document.getPageCount(), "document");
    return document;
  };

  if (operation === "merge") {
    if (files.length < 2)
      throw new Error("Select at least two PDF files to merge.");
    const merged = await PDFDocument.create();
    for (let index = 0; index < files.length; index += 1) {
      const source = await load(files[index]);
      validatePdfPageCount(
        merged.getPageCount() + source.getPageCount(),
        "document",
      );
      const pages = await merged.copyPages(source, source.getPageIndices());
      pages.forEach((page) => merged.addPage(page));
      onProgress(
        Math.round(((index + 1) / files.length) * 90),
        "Adding " + files[index].name,
      );
    }
    outputs.push(toOutput("merged.pdf", await merged.save()));
  } else if (operation === "split" || operation === "extract") {
    if (files.length !== 1) throw new Error("Select one PDF file.");
    const source = await load(files[0]);
    const groups =
      operation === "split" && !options.ranges?.trim()
        ? Array.from({ length: source.getPageCount() }, (_, index) => [index])
        : parsePageGroups(options.ranges ?? "", source.getPageCount());
    for (let index = 0; index < groups.length; index += 1) {
      const target = await PDFDocument.create();
      const pages = await target.copyPages(source, groups[index]);
      pages.forEach((page) => target.addPage(page));
      outputs.push(
        toOutput(
          fileStem(files[0].name) +
            "-" +
            String(index + 1).padStart(2, "0") +
            ".pdf",
          await target.save(),
        ),
      );
      onProgress(
        Math.round(((index + 1) / groups.length) * 95),
        "Preparing part " + (index + 1),
      );
    }
  } else if (operation === "delete") {
    if (files.length !== 1) throw new Error("Select one PDF file.");
    const document = await load(files[0]);
    const selected = new Set(
      parsePageGroups(options.ranges ?? "", document.getPageCount()).flat(),
    );
    if (selected.size >= document.getPageCount())
      throw new Error("A PDF must keep at least one page.");
    [...selected]
      .sort((a, b) => b - a)
      .forEach((page) => document.removePage(page));
    outputs.push(
      toOutput(
        fileStem(files[0].name) + "-pages-removed.pdf",
        await document.save(),
      ),
    );
  } else if (operation === "rotate") {
    if (files.length !== 1) throw new Error("Select one PDF file.");
    const document = await load(files[0]);
    const angle = Number(options.angle);
    if (![90, 180, 270].includes(angle))
      throw new Error("Choose a rotation of 90, 180, or 270 degrees.");
    const pageIndexes = options.ranges?.trim()
      ? new Set(parsePageGroups(options.ranges, document.getPageCount()).flat())
      : new Set(document.getPageIndices());
    document.getPages().forEach((page, index) => {
      if (pageIndexes.has(index))
        page.setRotation(degrees((page.getRotation().angle + angle) % 360));
    });
    outputs.push(
      toOutput(fileStem(files[0].name) + "-rotated.pdf", await document.save()),
    );
  } else if (operation === "reorder") {
    if (files.length !== 1) throw new Error("Select one PDF file.");
    const source = await load(files[0]);
    const order = (options.order ?? "")
      .split(",")
      .map((value) => Number(value.trim()));
    if (
      order.length !== source.getPageCount() ||
      order.some(
        (page) =>
          !Number.isInteger(page) || page < 1 || page > source.getPageCount(),
      ) ||
      new Set(order).size !== order.length
    ) {
      throw new Error(
        "Enter every page once in the desired order, for example 2,1,3 (" +
          source.getPageCount() +
          " pages).",
      );
    }
    const target = await PDFDocument.create();
    const pages = await target.copyPages(
      source,
      order.map((page) => page - 1),
    );
    pages.forEach((page) => target.addPage(page));
    outputs.push(
      toOutput(fileStem(files[0].name) + "-reordered.pdf", await target.save()),
    );
  } else if (operation === "images-to-pdf") {
    const images = options.imageBytes ?? [];
    if (images.length === 0)
      throw new Error("Select one or more PNG or JPEG images.");
    const document = await PDFDocument.create();
    for (let index = 0; index < images.length; index += 1) {
      const bytes = new Uint8Array(images[index]);
      let image;
      try {
        image = await document.embedJpg(bytes);
      } catch {
        image = await document.embedPng(bytes);
      }
      const page = document.addPage([image.width, image.height]);
      page.drawImage(image, {
        x: 0,
        y: 0,
        width: image.width,
        height: image.height,
      });
      onProgress(
        Math.round(((index + 1) / images.length) * 90),
        "Adding image " + (index + 1) + " of " + images.length,
      );
    }
    outputs.push(toOutput("images.pdf", await document.save()));
  }
  onProgress(100, "Ready to download");
  return outputs;
}

export type PdfDoc = PDFDocument;
