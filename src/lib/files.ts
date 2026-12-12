export interface FileValidationOptions {
  maxBytes?: number;
  allowedMimeTypes?: readonly string[];
}

export interface FileValidationResult {
  valid: boolean;
  reason?: "empty" | "too-large" | "unsupported-type" | "signature-mismatch";
  message?: string;
}

export const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_HEADER_BYTES = 1024 * 1024;

const SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/png": (b) =>
    b.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => b[index] === byte),
  "image/jpeg": (b) =>
    b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/gif": (b) =>
    b.length >= 6 &&
    /^GIF8[79]a$/.test(new TextDecoder().decode(b.subarray(0, 6))),
  "image/webp": (b) =>
    b.length >= 12 &&
    new TextDecoder().decode(b.subarray(0, 4)) === "RIFF" &&
    new TextDecoder().decode(b.subarray(8, 12)) === "WEBP",
  "image/bmp": (b) => b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d,
};
const EXTENSION_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
};

export async function identifyImageType(
  file: Blob,
): Promise<string | undefined> {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return Object.entries(SIGNATURES).find(([, matches]) => matches(bytes))?.[0];
}

export interface ImageDimensions {
  width: number;
  height: number;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readInt32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  );
}

function imageDimensions(width: number, height: number): ImageDimensions {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1
  )
    throw new Error("This image has invalid dimensions.");
  return { width, height };
}

function jpegDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
    throw new Error("This JPEG image has an invalid header.");
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return undefined;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) return undefined;
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    )
      continue;
    if (offset + 2 > bytes.length)
      throw new Error("This JPEG image has a truncated header.");
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLength < 2)
      throw new Error("This JPEG image has an invalid header.");
    const segmentEnd = offset + segmentLength;
    if (segmentEnd > bytes.length) {
      // Large metadata segments can push the frame header outside our bounded read.
      if (segmentEnd > MAX_IMAGE_HEADER_BYTES) return undefined;
      throw new Error("This JPEG image has a truncated header.");
    }
    const isFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isFrame) {
      if (segmentLength < 8)
        throw new Error("This JPEG image has an invalid frame header.");
      return imageDimensions(
        (bytes[offset + 5] << 8) | bytes[offset + 6],
        (bytes[offset + 3] << 8) | bytes[offset + 4],
      );
    }
    offset = segmentEnd;
  }
  return undefined;
}

function webpDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  if (bytes.length < 12)
    throw new Error("This WebP image has a truncated header.");
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const length = readUint32LE(bytes, offset + 4);
    const data = offset + 8;
    const end = data + length;
    if (type === "VP8X") {
      if (length < 10)
        throw new Error("This WebP image has an invalid VP8X header.");
      if (data + 10 > bytes.length)
        throw new Error("This WebP image has a truncated VP8X header.");
      return imageDimensions(
        readUint24LE(bytes, data + 4) + 1,
        readUint24LE(bytes, data + 7) + 1,
      );
    }
    if (type === "VP8 ") {
      if (length < 10)
        throw new Error("This WebP image has an invalid VP8 frame header.");
      if (data + 10 > bytes.length)
        throw new Error("This WebP image has a truncated VP8 frame header.");
      if (
        bytes[data + 3] !== 0x9d ||
        bytes[data + 4] !== 0x01 ||
        bytes[data + 5] !== 0x2a
      )
        throw new Error("This WebP image has an invalid VP8 frame header.");
      return imageDimensions(
        (bytes[data + 6] | (bytes[data + 7] << 8)) & 0x3fff,
        (bytes[data + 8] | (bytes[data + 9] << 8)) & 0x3fff,
      );
    }
    if (type === "VP8L") {
      if (length < 5)
        throw new Error("This WebP image has an invalid VP8L frame header.");
      if (data + 5 > bytes.length)
        throw new Error("This WebP image has a truncated VP8L frame header.");
      if (bytes[data] !== 0x2f)
        throw new Error("This WebP image has an invalid VP8L frame header.");
      const b1 = bytes[data + 1],
        b2 = bytes[data + 2];
      return imageDimensions(
        1 + b1 + ((b2 & 0x3f) << 8),
        1 +
          ((b2 >> 6) & 0x03) +
          (bytes[data + 3] << 2) +
          ((bytes[data + 4] & 0x0f) << 10),
      );
    }
    if (!Number.isSafeInteger(end) || end > bytes.length) {
      if (end > MAX_IMAGE_HEADER_BYTES) return undefined;
      throw new Error("This WebP image has a truncated header.");
    }
    offset = end + (length & 1);
  }
  return undefined;
}

function parseImageDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  const type = Object.entries(SIGNATURES).find(([, matches]) =>
    matches(bytes),
  )?.[0];
  if (!type) return undefined;
  if (type === "image/png") {
    if (bytes.length < 24)
      throw new Error("This PNG image has a truncated header.");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (
      view.getUint32(8) !== 13 ||
      String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR"
    )
      throw new Error("This PNG image has an invalid IHDR header.");
    return imageDimensions(view.getUint32(16), view.getUint32(20));
  }
  if (type === "image/jpeg") return jpegDimensions(bytes);
  if (type === "image/gif") {
    if (bytes.length < 10)
      throw new Error("This GIF image has a truncated header.");
    return imageDimensions(readUint16LE(bytes, 6), readUint16LE(bytes, 8));
  }
  if (type === "image/webp") return webpDimensions(bytes);
  if (type === "image/bmp") {
    if (bytes.length < 18)
      throw new Error("This BMP image has a truncated header.");
    const headerSize = readUint32LE(bytes, 14);
    if (headerSize === 12) {
      if (bytes.length < 26)
        throw new Error("This BMP image has a truncated header.");
      return imageDimensions(readUint16LE(bytes, 18), readUint16LE(bytes, 20));
    }
    if (headerSize < 40) return undefined;
    if (bytes.length < 30)
      throw new Error("This BMP image has a truncated header.");
    const width = readInt32LE(bytes, 18);
    const signedHeight = readInt32LE(bytes, 22);
    if (signedHeight === -0x80000000)
      throw new Error("This BMP image has invalid dimensions.");
    return imageDimensions(width, Math.abs(signedHeight));
  }
  return undefined;
}

/** Read dimensions from bounded image headers before allocating a decoded bitmap. */
export async function preflightImageDimensions(
  file: Blob,
  maxPixels = MAX_IMAGE_PIXELS,
): Promise<ImageDimensions | undefined> {
  const bytes = new Uint8Array(
    await file.slice(0, MAX_IMAGE_HEADER_BYTES).arrayBuffer(),
  );
  const dimensions = parseImageDimensions(bytes);
  if (dimensions && dimensions.width * dimensions.height > maxPixels)
    throw new Error(
      "Image dimensions exceed the " +
        Math.floor(maxPixels / 1_000_000) +
        " megapixel safety limit.",
    );
  return dimensions;
}

export async function validateImageFile(
  file: File,
  options: FileValidationOptions = {},
): Promise<FileValidationResult> {
  if (file.size === 0)
    return {
      valid: false,
      reason: "empty",
      message: "Choose a non-empty image file.",
    };
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (file.size > maxBytes)
    return {
      valid: false,
      reason: "too-large",
      message: "This image exceeds the " + formatFileSize(maxBytes) + " limit.",
    };
  const detected = await identifyImageType(file);
  if (!detected)
    return {
      valid: false,
      reason: "unsupported-type",
      message: "Use a PNG, JPEG, GIF, WebP, or BMP image.",
    };
  const mime = file.type.toLowerCase();
  const declaredType = mime === "image/jpg" ? "image/jpeg" : mime;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const extensionType = EXTENSION_MIME[extension];
  if (
    (declaredType &&
      declaredType !== "application/octet-stream" &&
      declaredType !== detected) ||
    (extensionType && extensionType !== detected)
  ) {
    return {
      valid: false,
      reason: "signature-mismatch",
      message: "The file extension or media type does not match its contents.",
    };
  }
  if (options.allowedMimeTypes && !options.allowedMimeTypes.includes(detected))
    return {
      valid: false,
      reason: "unsupported-type",
      message: "This image format is not supported by the selected tool.",
    };
  return { valid: true };
}

export function sanitizeFileName(name: string, fallback = "download"): string {
  const base = name
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 180)
    .replace(/[. ]+$/g, "");
  if (!base) return fallback;
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)
    ? "_" + base
    : base;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  let link: HTMLAnchorElement | undefined;
  try {
    link = document.createElement("a");
    link.href = objectUrl;
    link.download = sanitizeFileName(fileName);
    link.style.display = "none";
    document.body.append(link);
    link.click();
  } finally {
    link?.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

export function replaceFileExtension(
  fileName: string,
  extension: string,
): string {
  const safeName = sanitizeFileName(fileName, "image");
  const stem = safeName.replace(/\.[^.]*$/, "") || "image";
  const safeExtension = extension.replace(/^\./, "").replace(/[^a-z0-9]/gi, "");
  return safeExtension ? stem + "." + safeExtension : stem;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; value >= 1024 && i < units.length; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  return value.toFixed(value < 10 ? 1 : 0) + " " + unit;
}
