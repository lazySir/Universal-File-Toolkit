import type { PDFDocumentLoadingTask, PDFPageProxy } from "pdfjs-dist";
import type {
  OperationsFilter,
  PDFOperatorList,
  TextContent,
} from "pdfjs-dist/types/src/display/api";
import { replaceFileExtension, sanitizeFileName } from "./files";
import { parsePageGroups } from "./pdf-processing";
import { pdfjsApi, pdfDocumentOptions } from "./pdfjs-loader";
import {
  getSafePdfViewport,
  isPdfCancellation,
  PDF_RENDER_LIMITS,
  validatePdfPageCount,
} from "./pdf-runtime";
import type { PdfTask } from "./pdf-runtime";
import { createWordDocument, pagesToText } from "./word-document";
import type {
  ConversionPage,
  ConversionPicture,
  PositionedText,
  WordMode,
} from "./word-document";
import { collectPdfTextStyles, matchPdfTextColors } from "./pdf-text-style";
import { createOcrSession, OcrError } from "./ocr";
import type { OcrLanguage, OcrPage, OcrRectangle } from "./ocr";
import { cleanOcrBackground } from "./ocr-background";
import { findScannedFigures } from "./scanned-figures";
import { ruledTables } from "./ruled-tables";
import {
  findAsideGap,
  findScannedGrid,
  recoverAsideLine,
  recoverScanTable,
} from "./scanned-table";
import { analyzePdfPaint } from "./pdf-paint-order";
import { hasUnsupportedTextVisibility } from "./pdf-text-visibility";
import type { PdfVisibilityFont } from "./pdf-text-visibility";
import { extractPdfPictures } from "./pdf-pictures";

export type PdfWordMode = WordMode | "smart" | "ocr" | "ocr-layout";
export const PDF_OCR_MAX_PAGES = 10;

type OcrOperators = {
  save: number;
  restore: number;
  transform: number;
  paintImageXObject: number;
  showText: number;
  showSpacedText: number;
  nextLineShowText: number;
  nextLineSetSpacingShowText: number;
};

/** Avoid interpolation artifacts when a scan is already a single full-page raster. */
export function getOcrRenderPlan(
  operators: PDFOperatorList,
  viewport: { width: number; height: number; transform: number[] },
  ops: OcrOperators,
) {
  const fallback = { scale: 3, fullPageScan: false };
  const textOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);
  if (
    operators.fnArray.some((op) => textOps.has(op)) ||
    operators.fnArray.filter((op) => op === ops.paintImageXObject).length !== 1
  )
    return fallback;
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const multiply = (a: number[], b: number[]) => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  for (let index = 0; index < operators.fnArray.length; index++) {
    const op = operators.fnArray[index];
    if (op === ops.save) stack.push([...matrix]);
    else if (op === ops.restore) {
      const saved = stack.pop();
      if (!saved) return fallback;
      matrix = saved;
    } else if (op === ops.transform) {
      const args: unknown = operators.argsArray[index];
      if (
        !Array.isArray(args) ||
        args.length !== 6 ||
        !args.every(Number.isFinite)
      )
        return fallback;
      matrix = multiply(matrix, args as number[]);
    } else if (op === ops.paintImageXObject) {
      const args: unknown = operators.argsArray[index];
      if (
        !Array.isArray(args) ||
        ![args[1], args[2]].every(
          (n) => typeof n === "number" && Number.isFinite(n) && n > 0,
        )
      )
        return fallback;
      const image = multiply(viewport.transform, matrix);
      // Only axis-aligned, whole-page images qualify; partial images retain the default.
      const corners = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([x, y]) => [
        image[0] * x + image[2] * y + image[4],
        image[1] * x + image[3] * y + image[5],
      ]);
      const left = Math.min(...corners.map((p) => p[0]));
      const top = Math.min(...corners.map((p) => p[1]));
      const right = Math.max(...corners.map((p) => p[0]));
      const bottom = Math.max(...corners.map((p) => p[1]));
      const aligned =
        (Math.abs(image[1]) < 0.01 && Math.abs(image[2]) < 0.01) ||
        (Math.abs(image[0]) < 0.01 && Math.abs(image[3]) < 0.01);
      if (
        !aligned ||
        Math.abs(left) > 0.1 ||
        Math.abs(top) > 0.1 ||
        Math.abs(right - viewport.width) > 0.1 ||
        Math.abs(bottom - viewport.height) > 0.1
      )
        return fallback;
      const horizontal = Math.hypot(image[0], image[1]);
      const vertical = Math.hypot(image[2], image[3]);
      const scale = Math.min(3, args[1] / horizontal, args[2] / vertical);
      return Number.isFinite(scale) && scale > 0
        ? { scale, fullPageScan: true }
        : fallback;
    }
  }
  return fallback;
}

export interface PdfConversionOptions {
  kind: "word" | "text" | "images";
  wordMode?: PdfWordMode;
  ocr?: { language: OcrLanguage };
  onOcrProgress?: (
    percent: number,
    currentPage: number,
    totalPages: number,
    overallPercent: number,
  ) => void;
  ranges?: string;
  imageType?: "png" | "jpeg";
  scale?: number;
  task: PdfTask;
  onProgress?: (
    percent: number,
    currentPage: number,
    totalPages: number,
  ) => void;
}

export interface PdfConversionResult {
  outputs: { name: string; blob: Blob }[];
  ocrPages?: { number: number; confidence: number }[];
  warnings: {
    code:
      | "no-text"
      | "partial-text"
      | "layout-fallback"
      | "reflow-layout"
      | "smart-ocr"
      | "ocr-layout"
      | "ocr-text-only"
      | "ocr-preserved-text"
      | "ocr-table-fallback"
      | "ocr-low-confidence"
      | "ocr-empty";
    pages: number[];
  }[];
}

/** OCR coordinates refer to the actual bounded raster, including rounding. */
export function positionOcrText(
  result: OcrPage,
  raster: { width: number; height: number },
  page: { width: number; height: number },
): PositionedText[] {
  const sx = page.width / raster.width;
  const sy = page.height / raster.height;
  if (![sx, sy].every((value) => Number.isFinite(value) && value > 0))
    throw new OcrError(
      "ocr-invalid-result",
      "The OCR page has invalid dimensions.",
    );
  return result.lines
    .filter((line) => line.text.trim())
    .map((line) => {
      const { x0, x1, y0, y1 } = line.bbox;
      if (
        x0 < 0 ||
        y0 < 0 ||
        x1 > raster.width ||
        y1 > raster.height ||
        x1 <= x0 ||
        y1 <= y0
      )
        throw new OcrError(
          "ocr-invalid-result",
          "The OCR text falls outside the page.",
        );
      const height = (y1 - y0) * sy;
      const cjk = /[\u2e80-\u9fff]/u.test(line.text);
      return {
        text: line.text,
        x: x0 * sx,
        y: y0 * sy,
        width: (x1 - x0) * sx,
        height,
        // A glyph's ink bounds are smaller than the font em; this remains an estimate.
        fontSize: Math.min(400, Math.max(1, height / (cjk ? 0.9 : 0.8))),
        fontFamily: cjk ? "SimSun" : "Arial",
        direction: "ltr",
        color: "000000",
      };
    });
}

function styleSmartOcr(
  items: PositionedText[],
  table?: { top: number; bottom: number },
) {
  const entries: PositionedText[] = [];
  for (const item of items) {
    // Table word spacing already accounts for the measured glyph gaps.
    if (table && item.y >= table.top && item.y < table.bottom)
      entries.push(item);
    else
      item.text = item.text
        .trim()
        .replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, "$1");
  }
  // OCR ink bounds vary with descenders and CJK segmentation.
  if (!entries.length) return;
  const sizes = entries.map((item) => item.fontSize).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)];
  for (const entry of entries) entry.fontSize = median;
}

export class PdfConversionError extends Error {
  constructor(
    public readonly code:
      | "no-text"
      | "page-limit"
      | "ocr-page-limit"
      | "invalid-options"
      | "memory-limit",
    message: string,
  ) {
    super(message);
    this.name = "PdfConversionError";
  }
}

interface PdfFontInfo {
  name?: string;
  bold?: boolean;
  italic?: boolean;
}

function documentFontName(value: string): string {
  const original = value.replace(/^[A-Z]{6}\+/, "").trim();
  const alias = original.replace(/[\s,_-]/g, "");
  if (
    /^Arial(?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular)?(?:MT)?$/i.test(
      alias,
    )
  )
    return "Arial";
  if (
    /^TimesNewRoman(?:PS)?(?:BoldItalic|Bold|Italic|Regular)?(?:MT)?$/i.test(
      alias,
    )
  )
    return "Times New Roman";
  if (
    /^CourierNew(?:PS)?(?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular)?(?:MT)?$/i.test(
      alias,
    )
  )
    return "Courier New";
  const name = original.replace(
    /[-,](?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular|Roman)$/i,
    "",
  );
  if (/^Helvetica$/i.test(name)) return "Arial";
  if (/^Times$/i.test(name)) return "Times New Roman";
  if (/^Courier$/i.test(name)) return "Courier New";
  return name;
}

/** Word boxes support quarter turns, but cannot reproduce arbitrary PDF text matrices. */
function hasUnsupportedTextGeometry(content: TextContent): boolean {
  return content.items.some((item) => {
    if (!("str" in item) || !item.str.trim()) return false;
    if (
      !Array.isArray(item.transform) ||
      item.transform.length !== 6 ||
      !item.transform.every(Number.isFinite)
    )
      return true;
    const [a, b, c, d] = item.transform as number[];
    const baseline = Math.hypot(a, b);
    const normal = Math.hypot(c, d);
    if (baseline <= 0 || normal <= 0) return true;
    const angle = (Math.atan2(b, a) * 180) / Math.PI;
    const quarterTurnError = Math.abs(angle - Math.round(angle / 90) * 90);
    const shear = Math.abs(a * c + b * d) / (baseline * normal);
    const scalingDifference =
      Math.abs(baseline - normal) / Math.max(baseline, normal);
    // Tolerate normal PDF numeric rounding, without changing visible geometry.
    return quarterTurnError > 0.1 || shear > 0.005 || scalingDifference > 0.01;
  });
}

function hasUnsupportedCompositing(
  operators: PDFOperatorList | undefined,
  setGState: number,
): boolean {
  if (!operators) return false;
  return operators.fnArray.some((operation, index) => {
    if (operation !== setGState) return false;
    // PDF.js PartialEvaluator emits [states], where states contains [key,value]
    // pairs; Normal/Compatible become source-over and SMask None becomes false.
    const states: unknown = operators.argsArray[index]?.[0];
    if (!Array.isArray(states)) return true;
    return states.some((state: unknown) => {
      if (!Array.isArray(state)) return true;
      const [key, value] = state;
      if (key === "ca") return value !== 1;
      if (key === "BM") return value !== "source-over";
      if (key === "SMask") return value !== false;
      return false;
    });
  });
}

export function selectConversionPages(
  ranges: string,
  count: number,
  maximum: number,
): number[] {
  validatePdfPageCount(count, "document");
  const selected = ranges.trim()
    ? [
        ...new Set(
          parsePageGroups(ranges, count)
            .flat()
            .map((index) => index + 1),
        ),
      ]
    : Array.from({ length: count }, (_, index) => index + 1);
  if (selected.length > maximum) {
    throw new PdfConversionError(
      maximum === PDF_OCR_MAX_PAGES ? "ocr-page-limit" : "page-limit",
      "Convert no more than " +
        maximum +
        " pages at once. Choose a smaller page range.",
    );
  }
  return selected;
}

/** Keep the displayed page coordinate system, including PDF page rotation. */
export function extractPdfText(
  content: TextContent,
  viewportTransform: number[],
  fonts: Record<string, PdfFontInfo> = {},
): PositionedText[] {
  const [a, b, c, d, e, f] = viewportTransform;
  const scale = Math.hypot(a, b);
  if (
    viewportTransform.length !== 6 ||
    !viewportTransform.every(Number.isFinite) ||
    scale <= 0
  )
    return [];
  const items: PositionedText[] = [];
  for (const item of content.items) {
    if (
      !("str" in item) ||
      !item.str ||
      !Array.isArray(item.transform) ||
      item.transform.length !== 6 ||
      !item.transform.every(Number.isFinite)
    )
      continue;
    const [ia, ib, ic, id, ie, iff] = item.transform as number[];
    const tx = a * ia + c * ib;
    const ty = b * ia + d * ib;
    const nx = a * ic + c * id;
    const ny = b * ic + d * id;
    const x = a * ie + c * iff + e;
    const y = b * ie + d * iff + f;
    const baselineSize = Math.hypot(tx, ty);
    const fontSize = Math.hypot(nx, ny);
    if (
      ![fontSize, baselineSize, item.width, item.height].every(
        Number.isFinite,
      ) ||
      fontSize <= 0 ||
      baselineSize <= 0
    )
      continue;
    const style = content.styles[item.fontName];
    const ascent = Number.isFinite(style?.ascent) ? style.ascent : 0.8;
    const descent = Number.isFinite(style?.descent) ? style.descent : -0.2;
    const width = Math.max(0, item.width * scale);
    const corners = [
      [x + nx * ascent, y + ny * ascent],
      [x + nx * descent, y + ny * descent],
      [
        x + nx * ascent + (tx / baselineSize) * width,
        y + ny * ascent + (ty / baselineSize) * width,
      ],
      [
        x + nx * descent + (tx / baselineSize) * width,
        y + ny * descent + (ty / baselineSize) * width,
      ],
    ];
    const left = Math.min(...corners.map((point) => point[0]));
    const top = Math.min(...corners.map((point) => point[1]));
    const metadata = fonts[item.fontName];
    const font =
      item.fontName + " " + (metadata?.name || style?.fontFamily || "");
    const family = documentFontName(metadata?.name || style?.fontFamily || "");
    items.push({
      text: item.str,
      x: left,
      y: top,
      width: Math.max(...corners.map((point) => point[0])) - left,
      height: Math.max(...corners.map((point) => point[1])) - top,
      fontSize,
      fontFamily: family || undefined,
      bold: metadata?.bold || /bold|black|heavy|demi/i.test(font),
      italic: metadata?.italic || /italic|oblique/i.test(font),
      direction: item.dir === "rtl" ? "rtl" : "ltr",
      angle: (Math.atan2(ty, tx) * 180) / Math.PI,
      ...(Math.abs(ty) <= baselineSize * 0.001 && tx > 0
        ? { baseline: y }
        : {}),
    });
  }
  return items;
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  task: PdfTask,
  type: "png" | "jpeg",
  budget: { bytes: number },
): Promise<Blob> {
  task.assertCurrent();
  const blob = await task.wait(
    new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) =>
          result
            ? resolve(result)
            : reject(
                new Error("The PDF page could not be exported as an image."),
              ),
        "image/" + type,
        0.92,
      ),
    ),
  );
  task.assertCurrent();
  if (blob.type !== "image/" + type)
    throw new Error("This browser does not support the selected image format.");
  budget.bytes += blob.size;
  if (budget.bytes > PDF_RENDER_LIMITS.maxExportBytes)
    throw new PdfConversionError(
      "memory-limit",
      "The conversion results exceed 200 MB. Convert fewer pages at a time.",
    );
  return blob;
}

async function encodeOcrPixels(
  image: ImageData,
  task: PdfTask,
  budget: { bytes: number },
  crop?: OcrRectangle,
): Promise<Blob> {
  task.assertCurrent();
  const canvas = document.createElement("canvas");
  canvas.width = crop?.width ?? image.width;
  canvas.height = crop?.height ?? image.height;
  try {
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Canvas conversion is unavailable in this browser.");
    if (crop) {
      const { left, top, width, height } = crop;
      context.putImageData(image, -left, -top, left, top, width, height);
    } else context.putImageData(image, 0, 0);
    return await encodeCanvas(canvas, task, "png", budget);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Scan enhancements are optional. Failure to encode a crop
 * must not invalidate the original page or spend an unbounded byte budget. */
async function encodeOptionalCrop(
  source: ImageData | NonNullable<ReturnType<typeof findScannedGrid>>,
  task: PdfTask,
  budget: { pixels: number; bytes: number },
  crop?: OcrRectangle,
) {
  const { width, height } = crop ?? source;
  const pixels = width * height;
  if (
    budget.pixels + pixels > PDF_RENDER_LIMITS.maxTotalExportPixels ||
    budget.bytes >= PDF_RENDER_LIMITS.maxExportBytes
  )
    return;
  budget.pixels += pixels;
  const next = { bytes: budget.bytes };
  try {
    const image =
      "pixels" in source
        ? new ImageData(source.pixels, source.width, source.height)
        : source;
    const blob = await encodeOcrPixels(image, task, next, crop);
    budget.bytes = next.bytes;
    return blob;
  } catch (error) {
    task.assertCurrent();
    if (
      isPdfCancellation(error) ||
      (error instanceof Error && error.name === "TimeoutError")
    )
      throw error;
    return;
  }
}

// Figure coordinates and both OCR readings refer to the visible raster.
// Reject the entire reading band when a table or text could be duplicated.
async function encodeScanFigures(
  image: ImageData,
  page: ConversionPage,
  panels: OcrRectangle[],
  grid: OcrRectangle | undefined,
  readings: OcrPage[],
  task: PdfTask,
  budget: { pixels: number; bytes: number },
) {
  const sx = page.width / image.width,
    sy = page.height / image.height;
  const pictures: ConversionPicture[] = [];
  for (const panel of panels) {
    const { left, top, width, height } = panel;
    const overlaps = (start: number, end: number) =>
      start < top + height && end > top;
    if (
      (grid && overlaps(grid.top, grid.top + grid.height)) ||
      readings.some((reading) =>
        reading.lines.some(({ bbox }) => overlaps(bbox.y0, bbox.y1)),
      )
    )
      continue;
    const png = await encodeOptionalCrop(image, task, budget, panel);
    if (!png) continue;
    const bytes = new Uint8Array(await task.wait(png.arrayBuffer()));
    task.assertCurrent();
    pictures.push({
      bytes,
      type: "png",
      x: left * sx,
      y: top * sy,
      width: width * sx,
      height: height * sy,
    });
  }
  return pictures;
}

async function renderPage(
  page: PDFPageProxy,
  task: PdfTask,
  type: "png" | "jpeg",
  scale: number,
  budget: { pixels: number; bytes: number },
  operationsFilter?: OperationsFilter,
  capturePixels = false,
): Promise<{ blob: Blob; width: number; height: number; pixels?: ImageData }> {
  task.assertCurrent();
  const viewport = getSafePdfViewport(page, scale);
  const width = Math.ceil(viewport.width);
  const height = Math.ceil(viewport.height);
  budget.pixels += width * height;
  if (budget.pixels > PDF_RENDER_LIMITS.maxTotalExportPixels) {
    throw new PdfConversionError(
      "memory-limit",
      "These pages exceed the conversion memory limit. Select fewer pages or a lower resolution.",
    );
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Canvas conversion is unavailable in this browser.");
    const render = page.render({
      canvas,
      canvasContext: context,
      viewport,
      background: "rgb(255,255,255)",
      operationsFilter,
    });
    const stopRender = task.onCancel(() => render.cancel());
    try {
      await task.wait(render.promise);
    } finally {
      stopRender();
    }
    task.assertCurrent();
    const pixels = capturePixels
      ? context.getImageData(0, 0, width, height)
      : undefined;
    const blob = await encodeCanvas(canvas, task, type, budget);
    return { blob, width, height, ...(pixels ? { pixels } : {}) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function convertPdf(
  file: File,
  options: PdfConversionOptions,
): Promise<PdfConversionResult> {
  const { task } = options;
  task.assertCurrent();
  const mode = options.wordMode ?? "smart";
  const smart = options.kind === "word" && mode === "smart";
  const imageType = options.imageType ?? "png";
  const scale = options.scale ?? 1.5;
  if (
    !["word", "text", "images"].includes(options.kind) ||
    ![
      "smart",
      "editable",
      "appearance",
      "reflow",
      "ocr",
      "ocr-layout",
    ].includes(mode) ||
    (options.ocr !== undefined &&
      !["eng", "chi_sim+eng"].includes(options.ocr.language)) ||
    !["png", "jpeg"].includes(imageType) ||
    !Number.isFinite(scale) ||
    scale <= 0 ||
    scale > 4
  ) {
    throw new PdfConversionError(
      "invalid-options",
      "Choose a valid conversion mode, image format, and resolution between 0 and 4.",
    );
  }
  const raster =
    options.kind === "images" ||
    (options.kind === "word" && mode === "appearance");
  const usesOcr =
    smart ||
    (options.kind === "word" && (mode === "ocr" || mode === "ocr-layout")) ||
    (options.kind === "text" && options.ocr !== undefined);
  const maximum =
    usesOcr && !smart
      ? PDF_OCR_MAX_PAGES
      : options.kind === "text"
        ? 100
        : PDF_RENDER_LIMITS.maxExportPages;
  let ocrSession: ReturnType<typeof createOcrSession> | undefined;
  let ocrPage = 0;
  let ocrIndex = 0;
  let ocrTotal = 0;
  let ocrPercent = 0;
  let recognitionStart = 30;
  let recognitionEnd = 100;
  let loading: PDFDocumentLoadingTask | undefined;
  let destroyed = false;
  const destroy = () => {
    if (!loading || destroyed) return;
    destroyed = true;
    void loading.destroy().catch(() => undefined);
  };
  let unregister: (() => void) | undefined;
  try {
    const pdfjs = await task.wait(pdfjsApi());
    const data = await task.wait(file.arrayBuffer());
    task.assertCurrent();
    loading = pdfjs.getDocument({
      ...pdfDocumentOptions(data),
      fontExtraProperties: options.kind === "word",
    });
    unregister = task.onCancel(destroy);
    const pdf = await task.wait(loading.promise);
    task.assertCurrent();
    const selected = selectConversionPages(
      options.ranges ?? "",
      pdf.numPages,
      maximum,
    );
    const pages: ConversionPage[] = [];
    const outputs: PdfConversionResult["outputs"] = [];
    const noText: number[] = [];
    const layoutFallback: number[] = [];
    const ocrPages: { number: number; confidence: number }[] = [];
    const ocrEmpty: number[] = [];
    const ocrPreservedText: number[] = [];
    const tableFallback: number[] = [];
    const lowConfidence: number[] = [];
    const budget = { pixels: 0, bytes: 0 };
    const textOperations = new Set([
      pdfjs.OPS.showText,
      pdfjs.OPS.showSpacedText,
      pdfjs.OPS.nextLineShowText,
      pdfjs.OPS.nextLineSetSpacingShowText,
    ]);
    let totalCharacters = 0;
    for (let index = 0; index < selected.length; index += 1) {
      task.assertCurrent();
      const number = selected[index];
      const page = await task.wait(pdf.getPage(number));
      task.assertCurrent();
      try {
        const viewport = page.getViewport({ scale: 1 });
        if (
          ![viewport.width, viewport.height].every(
            (value) => Number.isFinite(value) && value > 0,
          )
        )
          throw new Error("This PDF page has invalid dimensions.");
        const converted: ConversionPage = {
          number,
          width: viewport.width,
          height: viewport.height,
          items: [],
        };
        let pageHasText = false;
        let recognized = false;
        const extractPictures = (
          operators: PDFOperatorList,
          items: PositionedText[],
        ) => extractPdfPictures(page, operators, viewport, task, budget, items);
        const recognizePage = async (knownOperators?: PDFOperatorList) => {
          // Smart conversion caps only pages that actually need recognition.
          // Stop before allocating an eleventh raster or starting another job.
          if (smart && ocrPages.length >= PDF_OCR_MAX_PAGES)
            throw new PdfConversionError(
              "ocr-page-limit",
              "This conversion needs OCR on more than 10 pages. Choose a smaller page range; native text pages do not count toward this recognition limit.",
            );
          ocrPage = number;
          ocrIndex = index;
          ocrTotal = selected.length;
          ocrPercent = 0;
          options.onOcrProgress?.(
            0,
            number,
            selected.length,
            Math.round((index / selected.length) * 90),
          );
          const operators =
            knownOperators ?? (await task.wait(page.getOperatorList()));
          task.assertCurrent();
          const plan = getOcrRenderPlan(operators, viewport, pdfjs.OPS);
          const rendered = await renderPage(
            page,
            task,
            "png",
            plan.scale,
            budget,
            undefined,
            smart || (options.kind === "word" && mode === "ocr-layout"),
          );
          task.assertCurrent();
          // Never reuse path geometry or text from the discarded native layer.
          const grid =
            smart && rendered.pixels
              ? findScannedGrid(
                  rendered.pixels,
                  converted,
                  task.assertCurrent,
                  plan.fullPageScan,
                )
              : undefined;
          const panels =
            smart && plan.fullPageScan && rendered.pixels
              ? findScannedFigures(rendered.pixels, task.assertCurrent)
              : [];
          if (smart && !panels.length) rendered.pixels = undefined;
          recognitionStart = 30;
          recognitionEnd = grid ? 75 : 100;
          ocrSession ??= createOcrSession(
            task,
            options.ocr?.language ?? "chi_sim+eng",
            (fraction, status) => {
              // Engine stages each use 0..1. Keep the visible page progress monotonic.
              const percent =
                status === "recognizing text"
                  ? recognitionStart +
                    fraction * (recognitionEnd - recognitionStart)
                  : fraction * 30;
              ocrPercent = Math.max(
                ocrPercent,
                Math.min(100, Math.round(percent)),
              );
              options.onOcrProgress?.(
                ocrPercent,
                ocrPage,
                ocrTotal,
                Math.round(((ocrIndex + ocrPercent / 100) / ocrTotal) * 90),
              );
            },
          );
          const pageReading = await task.wait(
            ocrSession.recognize(rendered.blob, grid ? "grid-page" : "page"),
          );
          task.assertCurrent();
          const pageItems = positionOcrText(pageReading, rendered, converted);
          let result = pageReading;
          converted.items = pageItems;
          // Use at most one extra job. When side text rules out a table,
          // check a possible missing line between existing notes instead.
          const gap = grid && findAsideGap(grid, pageReading, rendered.width);
          const crop = gap
            ? rendered.blob
            : grid &&
              !pageReading.invalidWordLayout &&
              (await encodeOptionalCrop(grid, task, budget));
          task.assertCurrent();
          if (grid && crop) {
            recognitionStart = 75;
            recognitionEnd = 100;
            try {
              const reading = await task.wait(
                ocrSession.recognize(crop, gap ?? "table"),
              );
              task.assertCurrent();
              const recovered = gap
                ? recoverAsideLine(gap, pageReading, reading)
                : recoverScanTable(grid, pageReading, reading);
              if (recovered) {
                converted.items = positionOcrText(
                  recovered,
                  rendered,
                  converted,
                );
                if (!gap) converted.rules = grid.rules;
                result = recovered;
              }
            } catch (error) {
              task.assertCurrent();
              if (!(error instanceof OcrError)) throw error;
              // A failed worker disposes itself. Recreate it on the next page.
              await ocrSession.dispose();
              ocrSession = undefined;
            }
          }
          if (smart) {
            // Avoid duplicate text in pictures with either reading. Validate the
            // final reading band with the same rules as the Word exporter.
            converted.pictures = await extractPictures(
              operators,
              converted.rules
                ? [...pageItems, ...converted.items]
                : converted.items,
            );
            if (
              rendered.pixels &&
              converted.items.length &&
              !converted.pictures.length
            ) {
              converted.pictures = await encodeScanFigures(
                rendered.pixels,
                converted,
                panels,
                grid?.skew?.bounds ?? grid,
                pageReading === result ? [result] : [pageReading, result],
                task,
                budget,
              );
            }
            rendered.pixels = undefined;
            const table = converted.rules && ruledTables(converted)[0]?.grid;
            if (grid && !table) {
              tableFallback.push(number);
              if (converted.rules) {
                converted.rules = undefined;
                converted.items = pageItems;
                result = pageReading;
              }
            }
            styleSmartOcr(converted.items, table);
          }
          pageHasText = converted.items.some((item) => item.text.trim());
          recognized = true;
          ocrPages.push({ number, confidence: result.confidence });
          if (!pageHasText) ocrEmpty.push(number);
          else if (
            result.confidence < 70 ||
            result.lines.some(
              (line) => line.text.trim() && line.confidence < 70,
            )
          )
            lowConfidence.push(number);
          if (options.kind === "word" && mode === "ocr-layout") {
            const pixels = rendered.pixels!;
            const cleaned = cleanOcrBackground(
              pixels,
              result.lines,
              task.assertCurrent,
            );
            task.assertCurrent();
            const editableLines = cleaned.editableLineIndexes.map(
              (line) => result.lines[line],
            );
            converted.items = positionOcrText(
              { ...result, lines: editableLines },
              rendered,
              converted,
            );
            converted.items.forEach((item, line) => {
              item.color = cleaned.editableLineColors[line];
            });
            if (
              cleaned.preservedLineIndexes.some((line) =>
                result.lines[line].text.trim(),
              )
            )
              ocrPreservedText.push(number);
            let background = rendered.blob;
            if (cleaned.editableLineIndexes.length) {
              pixels.data.set(cleaned.pixels);
              background = await encodeOcrPixels(pixels, task, budget);
            }
            const bytes = new Uint8Array(
              await task.wait(background.arrayBuffer()),
            );
            task.assertCurrent();
            converted.image = {
              bytes,
              width: viewport.width,
              height: viewport.height,
              type: "png",
            };
          }
          options.onOcrProgress?.(
            100,
            number,
            selected.length,
            Math.round(((index + 1) / selected.length) * 90),
          );
        };
        if (raster) {
          const type = options.kind === "word" ? "png" : imageType;
          const { blob } = await renderPage(page, task, type, scale, budget);
          task.assertCurrent();
          if (options.kind === "images") {
            const stem = replaceFileExtension(file.name, "");
            outputs.push({
              name: sanitizeFileName(
                stem +
                  "-page-" +
                  String(number).padStart(3, "0") +
                  "." +
                  (type === "jpeg" ? "jpg" : "png"),
              ),
              blob,
            });
          } else {
            const bytes = new Uint8Array(await task.wait(blob.arrayBuffer()));
            task.assertCurrent();
            converted.image = {
              bytes,
              width: viewport.width,
              height: viewport.height,
              type,
            };
          }
        } else if (
          options.kind === "word" &&
          (mode === "ocr" || mode === "ocr-layout")
        ) {
          await recognizePage();
        } else {
          const content = await task.wait(page.getTextContent());
          task.assertCurrent();
          const fonts: Record<string, PdfFontInfo> = {};
          const visibilityFonts: Record<string, PdfVisibilityFont> = {};
          let operatorList:
            Awaited<ReturnType<PDFPageProxy["getOperatorList"]>> | undefined;
          if (options.kind === "word") {
            operatorList = await task.wait(page.getOperatorList());
            task.assertCurrent();
            // Fonts used only for unpainted spaces can be absent from
            // getTextContent().styles, but still affect clip safety.
            const fontNames = new Set(Object.keys(content.styles));
            operatorList.fnArray.forEach((operation, operationIndex) => {
              const args = operatorList!.argsArray[operationIndex] ?? [];
              if (
                operation === pdfjs.OPS.setFont &&
                typeof args[0] === "string"
              )
                fontNames.add(args[0]);
              else if (
                operation === pdfjs.OPS.setGState &&
                Array.isArray(args[0])
              )
                for (const entry of args[0]) {
                  if (
                    Array.isArray(entry) &&
                    entry[0] === "Font" &&
                    Array.isArray(entry[1]) &&
                    typeof entry[1][0] === "string"
                  )
                    fontNames.add(entry[1][0]);
                }
            });
            for (const name of fontNames) {
              if (!page.commonObjs.has(name)) continue;
              const raw: unknown = page.commonObjs.get(name);
              if (!raw || typeof raw !== "object") continue;
              const font = raw as {
                name?: unknown;
                bold?: unknown;
                italic?: unknown;
                black?: unknown;
                cssFontInfo?: { fontFamily?: unknown };
                systemFontInfo?: { baseFontName?: unknown };
                isType3Font?: unknown;
                missingFile?: unknown;
                isInvalidPDFjsFont?: unknown;
              };
              if (
                typeof font.isType3Font === "boolean" &&
                typeof font.missingFile === "boolean" &&
                typeof font.isInvalidPDFjsFont === "boolean"
              )
                visibilityFonts[name] = {
                  isType3Font: font.isType3Font,
                  missingFile: font.missingFile,
                  isInvalidPDFjsFont: font.isInvalidPDFjsFont,
                };
              const family =
                font.name ??
                font.cssFontInfo?.fontFamily ??
                font.systemFontInfo?.baseFontName;
              fonts[name] = {
                name: typeof family === "string" ? family : undefined,
                bold: font.bold === true || font.black === true,
                italic: font.italic === true,
              };
            }
          }
          converted.items = extractPdfText(content, viewport.transform, fonts);
          if (operatorList) {
            const styles = collectPdfTextStyles(operatorList, pdfjs.OPS);
            const colors = matchPdfTextColors(
              converted.items.map((item) => ({ str: item.text })),
              styles,
            );
            converted.items.forEach((item, itemIndex) => {
              item.color = colors[itemIndex];
            });
          }
          const hasText = converted.items.some((item) => item.text.trim());
          pageHasText = hasText;
          if (options.kind === "text" && options.ocr && !hasText) {
            await recognizePage();
          }
          if (options.kind === "word") {
            // Visibility constraints can make extracted characters differ from
            // what is actually painted. Never reuse those strings for OCR pages.
            const paint = analyzePdfPaint(
              operatorList,
              pdfjs.OPS,
              viewport.transform,
              converted.items,
            );
            const visibilityRisk =
              hasUnsupportedCompositing(operatorList, pdfjs.OPS.setGState) ||
              hasUnsupportedTextVisibility(
                operatorList,
                pdfjs.OPS,
                viewport,
                smart ? converted.items : undefined,
                visibilityFonts,
              ) ||
              paint.occluded ||
              Boolean(
                operatorList?.fnArray.some((operation, operationIndex) => {
                  if (operation !== pdfjs.OPS.setTextRenderingMode)
                    return false;
                  const renderingMode = Number(
                    operatorList?.argsArray[operationIndex]?.[0],
                  );
                  // Stroke-only text uses its stroke color, while recovered
                  // Word runs carry fill colors. Recognize visible pixels so
                  // a white outline cannot become black editable text.
                  return (
                    renderingMode === 1 ||
                    (renderingMode >= (smart ? 3 : 1) && renderingMode <= 7)
                  );
                }),
              );
            if (
              hasText &&
              !visibilityRisk &&
              (smart || mode === "reflow") &&
              paint.rules.length
            )
              converted.rules = paint.rules;
            if (smart) {
              // Reflow can retain native characters even when exact colors or
              // text-box geometry cannot be recovered. Only visibility risks
              // and missing text require recognition of the visible page.
              if (!hasText || visibilityRisk) {
                converted.items = [];
                await recognizePage(operatorList);
              } else if (operatorList)
                converted.pictures = await extractPictures(
                  operatorList,
                  converted.items,
                );
            } else {
              // Legacy positioned modes prioritize page appearance and retain
              // a raster when their text boxes cannot reproduce the layout.
              const fallback =
                visibilityRisk ||
                Object.values(content.styles).some((style) => style.vertical) ||
                hasUnsupportedTextGeometry(content) ||
                converted.items.some(
                  (item) => item.text.trim() && item.color === undefined,
                );
              if (fallback) {
                converted.items = [];
                layoutFallback.push(number);
              }
              const filter: OperationsFilter | undefined =
                hasText && !fallback
                  ? (operationIndex, operatorList) =>
                      !textOperations.has(operatorList.fnArray[operationIndex])
                  : undefined;
              if (mode !== "reflow" || fallback || !hasText) {
                const { blob } = await renderPage(
                  page,
                  task,
                  "png",
                  scale,
                  budget,
                  filter,
                );
                task.assertCurrent();
                const bytes = new Uint8Array(
                  await task.wait(blob.arrayBuffer()),
                );
                task.assertCurrent();
                converted.image = {
                  bytes,
                  width: viewport.width,
                  height: viewport.height,
                  type: "png",
                };
              }
            }
          }
        }
        totalCharacters += converted.items.reduce(
          (sum, item) => sum + item.text.length,
          0,
        );
        if (totalCharacters > 5_000_000)
          throw new PdfConversionError(
            "memory-limit",
            "The extracted text exceeds the conversion limit. Choose fewer pages.",
          );
        if (!raster && !pageHasText && !recognized) noText.push(number);
        if (options.kind !== "images") pages.push(converted);
      } finally {
        page.cleanup();
      }
      task.assertCurrent();
      options.onProgress?.(
        Math.round(((index + 1) / selected.length) * 90),
        number,
        selected.length,
      );
    }
    task.assertCurrent();
    if (
      !raster &&
      !(
        options.kind === "word" &&
        (mode === "ocr-layout" || mode === "reflow")
      ) &&
      noText.length + ocrEmpty.length === selected.length &&
      !(smart && pages.some((page) => page.pictures?.length))
    ) {
      throw new PdfConversionError(
        "no-text",
        usesOcr
          ? "OCR did not detect readable text. Try a clearer scan or use appearance mode to preserve the pages."
          : "No editable text was found. This may be a scanned PDF. Use the appearance mode to preserve the pages as images, or use OCR before converting.",
      );
    }
    if (options.kind === "word") {
      const documentMode: WordMode = smart
        ? "reflow"
        : mode === "appearance" ||
            pages.every((page) => !page.items.some((item) => item.text.trim()))
          ? "appearance"
          : mode === "reflow"
            ? "reflow"
            : "editable";
      const bytes = createWordDocument(pages, documentMode);
      if (bytes.byteLength > PDF_RENDER_LIMITS.maxExportBytes)
        throw new PdfConversionError(
          "memory-limit",
          "The Word file exceeds 200 MB. Convert fewer pages at a time.",
        );
      outputs.push({
        name: replaceFileExtension(file.name, "docx"),
        blob: new Blob([new Uint8Array(bytes)], {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }),
      });
    } else if (options.kind === "text") {
      outputs.push({
        name: replaceFileExtension(file.name, "txt"),
        blob: new Blob([pagesToText(pages)], {
          type: "text/plain;charset=utf-8",
        }),
      });
    }
    task.assertCurrent();
    options.onProgress?.(100, selected[selected.length - 1], selected.length);
    task.assertCurrent();
    const warnings: PdfConversionResult["warnings"] = [];
    if (noText.length) warnings.push({ code: "partial-text", pages: noText });
    if (layoutFallback.length)
      warnings.push({ code: "layout-fallback", pages: layoutFallback });
    if (options.kind === "word" && (mode === "reflow" || smart)) {
      const flowingPages = pages
        .filter((page) => page.items.length)
        .map((page) => page.number);
      if (flowingPages.length)
        warnings.push({ code: "reflow-layout", pages: flowingPages });
    }
    if (smart && ocrPages.length)
      warnings.push({
        code: "smart-ocr",
        pages: ocrPages.map((page) => page.number),
      });
    if (
      options.kind === "word" &&
      (mode === "ocr" || mode === "ocr-layout") &&
      ocrPages.length
    )
      warnings.push({
        code: mode === "ocr-layout" ? "ocr-layout" : "ocr-text-only",
        pages: ocrPages.map((page) => page.number),
      });
    if (ocrPreservedText.length)
      warnings.push({ code: "ocr-preserved-text", pages: ocrPreservedText });
    if (tableFallback.length)
      warnings.push({ code: "ocr-table-fallback", pages: tableFallback });
    if (lowConfidence.length)
      warnings.push({ code: "ocr-low-confidence", pages: lowConfidence });
    if (ocrEmpty.length) warnings.push({ code: "ocr-empty", pages: ocrEmpty });
    return { outputs, warnings, ...(ocrPages.length ? { ocrPages } : {}) };
  } finally {
    await ocrSession?.dispose();
    unregister?.();
    destroy();
  }
}
