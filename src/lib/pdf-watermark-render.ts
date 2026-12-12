import type { PdfWatermarkSettings, PdfWatermarkStamp } from "./pdf-types";
import { validatePdfWatermarkSettings } from "./pdf-watermark";

const PIXELS_PER_POINT = 2;
const MAX_CANVAS_SIDE = 4096;
const MAX_CANVAS_PIXELS = 4_000_000;
const MAX_PNG_BYTES = 4_000_000;
const MAX_LAYOUT_WIDTH = 14_400;
const MAX_LAYOUT_HEIGHT = 1024;

export class PdfWatermarkRenderError extends Error {
  readonly code = "watermark-render";

  constructor(message: string) {
    super(message);
    this.name = "PdfWatermarkRenderError";
  }
}

function applyTextStyle(
  context: CanvasRenderingContext2D,
  settings: PdfWatermarkSettings,
) {
  context.font =
    `600 ${settings.fontSize * PIXELS_PER_POINT}px ` +
    '"Microsoft YaHei", "PingFang SC", Arial, sans-serif';
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.fillStyle = settings.color;
}

export async function renderPdfWatermarkStamp(
  settings: PdfWatermarkSettings,
): Promise<PdfWatermarkStamp> {
  validatePdfWatermarkSettings(settings);
  let canvas: HTMLCanvasElement | undefined;
  try {
    if (typeof document === "undefined")
      throw new PdfWatermarkRenderError(
        "Text watermark rendering is unavailable in this browser.",
      );
    await document.fonts?.ready;
    canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context)
      throw new PdfWatermarkRenderError(
        "Text watermark rendering is unavailable in this browser.",
      );
    applyTextStyle(context, settings);
    const text = settings.text.trim();
    const metrics = context.measureText(text);
    const fontPixels = settings.fontSize * PIXELS_PER_POINT;
    const left = Number.isFinite(metrics.actualBoundingBoxLeft)
      ? Math.min(0, -metrics.actualBoundingBoxLeft)
      : 0;
    const right = Math.max(
      metrics.width,
      Number.isFinite(metrics.actualBoundingBoxRight)
        ? metrics.actualBoundingBoxRight
        : 0,
    );
    const ascent = Number.isFinite(metrics.actualBoundingBoxAscent)
      ? Math.max(0, metrics.actualBoundingBoxAscent)
      : fontPixels;
    const descent = Number.isFinite(metrics.actualBoundingBoxDescent)
      ? Math.max(0, metrics.actualBoundingBoxDescent)
      : fontPixels * 0.3;
    const padding = Math.max(2, Math.ceil(fontPixels * 0.12));
    const width = Math.ceil(right - left + padding * 2);
    const height = Math.ceil(ascent + descent + padding * 2);
    if (
      ![width, height].every((value) => Number.isFinite(value) && value > 0) ||
      width / PIXELS_PER_POINT > MAX_LAYOUT_WIDTH ||
      height / PIXELS_PER_POINT > MAX_LAYOUT_HEIGHT
    )
      throw new PdfWatermarkRenderError(
        "The watermark is too large to render. Use shorter text or a smaller font.",
      );
    const rasterScale = Math.min(
      1,
      MAX_CANVAS_SIDE / width,
      MAX_CANVAS_SIDE / height,
      Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
    );
    canvas.width = Math.max(1, Math.floor(width * rasterScale));
    canvas.height = Math.max(1, Math.floor(height * rasterScale));
    // Resizing clears all canvas state. Leave its background transparent; the
    // PDF worker applies opacity and rotation to the resulting image.
    applyTextStyle(context, settings);
    context.scale(canvas.width / width, canvas.height / height);
    context.fillText(text, padding - left, padding + ascent);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas!.toBlob(
        (result) =>
          result
            ? resolve(result)
            : reject(
                new PdfWatermarkRenderError(
                  "The watermark PNG could not be created.",
                ),
              ),
        "image/png",
      ),
    );
    if (blob.type !== "image/png" || blob.size > MAX_PNG_BYTES)
      throw new PdfWatermarkRenderError(
        "The watermark PNG is unavailable or too large. Use shorter text.",
      );
    return {
      bytes: await blob.arrayBuffer(),
      width: width / PIXELS_PER_POINT,
      height: height / PIXELS_PER_POINT,
    };
  } catch (reason) {
    if (reason instanceof PdfWatermarkRenderError) throw reason;
    throw new PdfWatermarkRenderError(
      "The watermark could not be rendered with this device's fonts.",
    );
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
