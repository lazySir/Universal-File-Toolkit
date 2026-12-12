import type { PdfWatermarkOptions, PdfWatermarkSettings } from "./pdf-types";
export type {
  PdfWatermarkOptions,
  PdfWatermarkSettings,
  PdfWatermarkStamp,
} from "./pdf-types";

export interface PdfWatermarkPlacement {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  /** Counterclockwise on the displayed page, whose origin is its top left. */
  angle: number;
}

const MAX_PNG_BYTES = 4 * 1024 * 1024;
const MAX_PNG_PIXELS = 4_000_000;
const MAX_PLACEMENTS = 200;
export const MAX_TOTAL_WATERMARK_PLACEMENTS = 10_000;
const MIN_VISIBLE_SCALE = 0.25;

function validateStyle(
  value: Pick<PdfWatermarkOptions, "opacity" | "angle" | "placement">,
) {
  if (
    !value ||
    !Number.isFinite(value.opacity) ||
    value.opacity < 0.05 ||
    value.opacity > 1
  )
    throw new Error("Watermark opacity must be between 0.05 and 1.");
  if (!Number.isFinite(value.angle) || value.angle < -90 || value.angle > 90)
    throw new Error("Watermark angle must be between -90 and 90 degrees.");
  if (value.placement !== "center" && value.placement !== "tile")
    throw new Error("Choose center or tile watermark placement.");
}

export function validatePdfWatermarkSettings(
  settings: PdfWatermarkSettings,
): void {
  if (
    !settings ||
    typeof settings.text !== "string" ||
    !settings.text.trim() ||
    Array.from(settings.text.trim()).length > 120 ||
    /[\u0000-\u001f\u007f\u2028\u2029]/u.test(settings.text)
  )
    throw new Error(
      "Watermark text must contain 1 to 120 Unicode characters on a single line.",
    );
  if (
    !Number.isFinite(settings.fontSize) ||
    settings.fontSize < 12 ||
    settings.fontSize > 96
  )
    throw new Error("Watermark font size must be between 12 and 96 points.");
  if (
    typeof settings.color !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(settings.color)
  )
    throw new Error("Watermark color must use #RRGGBB.");
  validateStyle(settings);
}

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index++) {
    crc ^= bytes[index];
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Check dimensions and chunk bounds before pdf-lib allocates decompressed pixels. */
export function validatePdfWatermarkOptions(
  options: PdfWatermarkOptions | undefined,
): void {
  if (!options)
    throw new Error("Choose watermark settings before processing the PDF.");
  validateStyle(options);
  const stamp = options.stamp;
  if (
    !stamp ||
    ![stamp.width, stamp.height].every(
      (value) => Number.isFinite(value) && value >= 1,
    ) ||
    stamp.width > 14400 ||
    stamp.height > 1024
  )
    throw new Error(
      "Watermark dimensions must be between 1 and 14400 by 1024 PDF points.",
    );
  if (
    !(stamp.bytes instanceof ArrayBuffer) ||
    stamp.bytes.byteLength < 45 ||
    stamp.bytes.byteLength > MAX_PNG_BYTES
  )
    throw new Error("Watermark PNG must be no larger than 4 MB.");
  const bytes = new Uint8Array(stamp.bytes);
  if (
    ![137, 80, 78, 71, 13, 10, 26, 10].every(
      (value, index) => bytes[index] === value,
    )
  )
    throw new Error("Watermark data must be a valid PNG.");
  const view = new DataView(stamp.bytes);
  let offset = 8,
    chunks = 0,
    hasData = false,
    dataClosed = false,
    idatStarted = false,
    hasHeader = false,
    hasPalette = false,
    colorType = -1,
    ended = false;
  while (offset < bytes.length) {
    if (++chunks > 1024 || offset + 12 > bytes.length)
      throw new Error("Invalid watermark PNG chunk data.");
    const length = view.getUint32(offset);
    const end = offset + length + 12;
    if (end > bytes.length)
      throw new Error("Invalid watermark PNG chunk length.");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!/^[A-Za-z]{4}$/.test(type) || type.charCodeAt(2) >= 97)
      throw new Error("Invalid watermark PNG chunk type.");
    if (!hasHeader && type !== "IHDR")
      throw new Error("The PNG header must be the first chunk.");
    if (hasHeader && type === "IHDR")
      throw new Error("A PNG must contain exactly one header.");
    if (
      type[0] === type[0].toUpperCase() &&
      !["IHDR", "PLTE", "IDAT", "IEND"].includes(type)
    )
      throw new Error(
        "Unsupported critical watermark PNG chunk: " + type + ".",
      );
    if (idatStarted && type !== "IDAT") dataClosed = true;
    if (crc32(bytes, offset + 4, end - 4) !== view.getUint32(end - 4))
      throw new Error("Invalid watermark PNG checksum.");
    if (type === "IHDR") {
      if (type !== "IHDR" || length !== 13)
        throw new Error("Invalid watermark PNG header.");
      hasHeader = true;
      const width = view.getUint32(offset + 8),
        height = view.getUint32(offset + 12);
      const depth = bytes[offset + 16],
        color = bytes[offset + 17];
      const depths: Record<number, number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      };
      if (
        !width ||
        !height ||
        width > 4096 ||
        height > 4096 ||
        width * height > MAX_PNG_PIXELS
      )
        throw new Error(
          "Watermark PNG exceeds the 4096-pixel or 4-million-pixel limit.",
        );
      if (
        !depths[color]?.includes(depth) ||
        bytes[offset + 18] !== 0 ||
        bytes[offset + 19] !== 0 ||
        bytes[offset + 20] > 1
      )
        throw new Error("Invalid watermark PNG format.");
      colorType = color;
    } else if (["acTL", "fcTL", "fdAT"].includes(type))
      throw new Error("Watermark PNG must contain a single image.");
    if (type === "PLTE") {
      if (hasPalette || hasData || length < 3 || length > 768 || length % 3)
        throw new Error("Invalid watermark PNG palette.");
      hasPalette = true;
    }
    if (type === "IDAT") {
      if (dataClosed)
        throw new Error("Watermark PNG IDAT chunks must be contiguous.");
      if (colorType === 3 && !hasPalette)
        throw new Error("Indexed watermark PNG requires a palette.");
      idatStarted = true;
      hasData ||= length > 0;
    }
    if (type === "IEND") {
      if (length !== 0 || !hasData || end !== bytes.length)
        throw new Error("Invalid watermark PNG image data.");
      ended = true;
      break;
    }
    offset = end;
  }
  if (!ended) throw new Error("Incomplete watermark PNG data.");
}

export function getPdfWatermarkPlacements(
  pageWidth: number,
  pageHeight: number,
  stampWidth: number,
  stampHeight: number,
  placement: "center" | "tile",
  angle: number,
): PdfWatermarkPlacement[] {
  if (
    ![pageWidth, pageHeight, stampWidth, stampHeight].every(
      (value) => Number.isFinite(value) && value > 0,
    ) ||
    pageWidth > 14400 ||
    pageHeight > 14400
  )
    throw new Error(
      "Watermark page and stamp dimensions must be finite and positive, with paper no larger than 14400 points.",
    );
  validateStyle({ opacity: 1, placement, angle });
  const radians = (angle * Math.PI) / 180;
  const cosine = Math.abs(Math.cos(radians)),
    sine = Math.abs(Math.sin(radians));
  const margin = Math.min(24, pageWidth * 0.05, pageHeight * 0.05);
  const availableWidth = pageWidth - margin * 2,
    availableHeight = pageHeight - margin * 2;
  const scale = Math.min(
    1,
    availableWidth / (stampWidth * cosine + stampHeight * sine),
    availableHeight / (stampWidth * sine + stampHeight * cosine),
  );
  const width = stampWidth * scale,
    height = stampHeight * scale;
  if (![width, height].every((value) => Number.isFinite(value) && value > 0))
    throw new Error("The watermark dimensions cannot be fitted to this page.");
  if (scale < MIN_VISIBLE_SCALE)
    throw new Error(
      "The watermark is too long for this page. Shorten the text or reduce its font size.",
    );
  if (placement === "center")
    return [
      { centerX: pageWidth / 2, centerY: pageHeight / 2, width, height, angle },
    ];
  const boxWidth = width * cosine + height * sine,
    boxHeight = width * sine + height * cosine;
  const gap = Math.max(24, Math.min(pageWidth, pageHeight) * 0.04);
  let columns = Math.max(
    1,
    Math.floor((availableWidth + gap) / (boxWidth + gap)),
  );
  let rows = Math.max(
    1,
    Math.floor((availableHeight + gap) / (boxHeight + gap)),
  );
  if (columns * rows > MAX_PLACEMENTS) {
    const factor = Math.sqrt((columns * rows) / MAX_PLACEMENTS);
    columns = Math.max(1, Math.floor(columns / factor));
    rows = Math.max(1, Math.floor(rows / factor));
    while (columns * rows > MAX_PLACEMENTS) {
      if (columns >= rows) columns--;
      else rows--;
    }
  }
  return Array.from({ length: columns * rows }, (_, index) => ({
    centerX:
      margin +
      boxWidth / 2 +
      (columns > 1
        ? ((index % columns) * (availableWidth - boxWidth)) / (columns - 1)
        : (availableWidth - boxWidth) / 2),
    centerY:
      margin +
      boxHeight / 2 +
      (rows > 1
        ? (Math.floor(index / columns) * (availableHeight - boxHeight)) /
          (rows - 1)
        : (availableHeight - boxHeight) / 2),
    width,
    height,
    angle,
  }));
}
