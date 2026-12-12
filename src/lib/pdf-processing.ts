import type { PDFDocument } from "pdf-lib";
import type {
  PdfOperation,
  PdfWorkerOptions,
  PdfWorkerOutput,
} from "./pdf-types";
import { PDF_RENDER_LIMITS, validatePdfPageCount } from "./pdf-runtime";
import {
  getPdfWatermarkPlacements,
  MAX_TOTAL_WATERMARK_PLACEMENTS,
  validatePdfWatermarkOptions,
} from "./pdf-watermark";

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
  options: PdfWorkerOptions,
  onProgress: (progress: number, message: string) => void,
): Promise<PdfWorkerOutput[]> {
  const {
    PDFDocument,
    degrees,
    PDFName,
    PDFNumber,
    pushGraphicsState,
    popGraphicsState,
    rectangle,
    clip,
    endPath,
  } = await import("pdf-lib");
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
  } else if (operation === "watermark") {
    if (files.length !== 1) throw new Error("Select one PDF file.");
    validatePdfWatermarkOptions(options.watermark);
    const watermark = options.watermark!;
    if (files[0].size > PDF_RENDER_LIMITS.maxExportBytes)
      throw new Error("The watermark PDF must be no larger than 200 MB.");
    const document = await load(files[0]);
    const selected = options.ranges?.trim()
      ? [
          ...new Set(
            parsePageGroups(options.ranges, document.getPageCount()).flat(),
          ),
        ]
      : document.getPageIndices();
    let totalPlacements = 0;
    const pages = selected.map((index) => {
      const page = document.getPage(index);
      const userUnitObject = page.node.getInheritableAttribute(
        PDFName.of("UserUnit"),
      );
      if (userUnitObject) {
        const userUnit = document.context.lookup(userUnitObject);
        if (!(userUnit instanceof PDFNumber) || userUnit.asNumber() !== 1)
          throw new Error(
            "Watermarks require PDF pages with UserUnit equal to 1.",
          );
      }
      const rawRotation = page.getRotation().angle;
      if (!Number.isFinite(rawRotation) || rawRotation % 90 !== 0)
        throw new Error(
          "Watermarks require page rotation in multiples of 90 degrees.",
        );
      const rotation = ((rawRotation % 360) + 360) % 360;
      const media = page.getMediaBox(),
        crop = page.getCropBox();
      if (
        ![media, crop].every(
          (box) =>
            [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
            box.width > 0 &&
            box.height > 0,
        )
      )
        throw new Error("This PDF page has invalid dimensions.");
      // Viewers show only the overlap of CropBox and MediaBox. Keep both boxes unchanged.
      const left = Math.max(media.x, crop.x),
        bottom = Math.max(media.y, crop.y);
      const right = Math.min(media.x + media.width, crop.x + crop.width);
      const top = Math.min(media.y + media.height, crop.y + crop.height);
      const width = right - left,
        height = top - bottom;
      const placements = getPdfWatermarkPlacements(
        rotation % 180 ? height : width,
        rotation % 180 ? width : height,
        watermark.stamp.width,
        watermark.stamp.height,
        watermark.placement,
        watermark.angle,
      );
      totalPlacements += placements.length;
      if (totalPlacements > MAX_TOTAL_WATERMARK_PLACEMENTS)
        throw new Error(
          "Watermarking is limited to 10000 placements per document. Choose fewer pages or use centered placement.",
        );
      return {
        page,
        index,
        rotation,
        left,
        bottom,
        right,
        top,
        width,
        height,
        placements,
      };
    });
    let image;
    try {
      image = await document.embedPng(watermark.stamp.bytes);
    } catch {
      throw new Error("Watermark data must be a valid PNG.");
    }
    onProgress(10, "Preparing watermark");
    for (const [index, item] of pages.entries()) {
      // pdf-lib normalizes loaded content streams with q/Q before appending this stream,
      // so an existing page transform or clipping path cannot affect the new overlay.
      item.page.pushOperators(
        pushGraphicsState(),
        rectangle(item.left, item.bottom, item.width, item.height),
        clip(),
        endPath(),
      );
      for (const stamp of item.placements) {
        let centerX: number, centerY: number;
        if (item.rotation === 90) {
          centerX = item.left + stamp.centerY;
          centerY = item.bottom + stamp.centerX;
        } else if (item.rotation === 180) {
          centerX = item.right - stamp.centerX;
          centerY = item.bottom + stamp.centerY;
        } else if (item.rotation === 270) {
          centerX = item.right - stamp.centerY;
          centerY = item.top - stamp.centerX;
        } else {
          centerX = item.left + stamp.centerX;
          centerY = item.top - stamp.centerY;
        }
        const angle = stamp.angle + item.rotation,
          radians = (angle * Math.PI) / 180;
        const cosine = Math.cos(radians),
          sine = Math.sin(radians);
        item.page.drawImage(image, {
          x: centerX - (cosine * stamp.width) / 2 + (sine * stamp.height) / 2,
          y: centerY - (sine * stamp.width) / 2 - (cosine * stamp.height) / 2,
          width: stamp.width,
          height: stamp.height,
          rotate: degrees(angle),
          opacity: watermark.opacity,
        });
      }
      item.page.pushOperators(popGraphicsState());
      onProgress(
        10 + Math.round(((index + 1) / pages.length) * 80),
        "Watermarking page " +
          (item.index + 1) +
          " of " +
          document.getPageCount(),
      );
    }
    const bytes = await document.save();
    if (bytes.byteLength > PDF_RENDER_LIMITS.maxExportBytes)
      throw new Error("The watermarked PDF exceeds the 200 MB output limit.");
    outputs.push(toOutput(fileStem(files[0].name) + "-watermarked.pdf", bytes));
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
