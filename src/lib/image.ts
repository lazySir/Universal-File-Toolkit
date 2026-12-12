export type ImageFormat = "image/png" | "image/jpeg" | "image/webp";
export interface ImageOptions {
  format: ImageFormat;
  quality: number;
  width: number;
  height: number;
  keepRatio: boolean;
  rotation: number;
  cropPercent: number;
  watermark: string;
}

export interface ImageGeometry {
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  width: number;
  height: number;
  rotation: number;
  rotated: boolean;
}

export interface DecodedImage {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  close: () => void;
}

export function decodeImage(
  source: Blob,
  signal: AbortSignal,
): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    let finished = false;
    let image: HTMLImageElement | undefined;
    let url = "";
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      if (image) {
        image.onload = null;
        image.onerror = null;
      }
      if (url) {
        URL.revokeObjectURL(url);
        url = "";
      }
    };
    const fail = (error: Error) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (image) image.src = "";
      reject(error);
    };
    const abort = () => fail(new DOMException("Cancelled", "AbortError"));
    const timeout = setTimeout(
      () => fail(new Error("Image decoding timed out. Try a smaller image.")),
      30_000,
    );
    signal.addEventListener("abort", abort, { once: true });
    if (typeof createImageBitmap === "function") {
      createImageBitmap(source).then(
        (bitmap) => {
          if (finished) {
            bitmap.close();
            return;
          }
          finished = true;
          cleanup();
          resolve({
            source: bitmap,
            width: bitmap.width,
            height: bitmap.height,
            close: () => bitmap.close(),
          });
        },
        () =>
          fail(
            new Error(
              "Could not decode this image. The file may be damaged or unsupported.",
            ),
          ),
      );
    } else {
      image = new Image();
      image.onload = () => {
        if (!image || finished) return;
        finished = true;
        cleanup();
        const loaded = image;
        resolve({
          source: loaded,
          width: loaded.naturalWidth,
          height: loaded.naturalHeight,
          close: () => {
            loaded.src = "";
          },
        });
      };
      image.onerror = () =>
        fail(
          new Error(
            "Could not decode this image. The file may be damaged or unsupported.",
          ),
        );
      url = URL.createObjectURL(source);
      image.src = url;
    }
  });
}

export function imageGeometry(
  sourceWidth: number,
  sourceHeight: number,
  options: ImageOptions,
): ImageGeometry {
  if (
    ![sourceWidth, sourceHeight].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    ) ||
    sourceWidth * sourceHeight > 40_000_000
  ) {
    throw new Error("Image dimensions exceed the 40 megapixel safety limit.");
  }
  if (
    ![
      options.width,
      options.height,
      options.cropPercent,
      options.rotation,
      options.quality,
    ].every(Number.isFinite)
  )
    throw new Error("Image settings must contain finite numbers.");
  if (
    options.width < 0 ||
    options.height < 0 ||
    options.cropPercent < 0 ||
    options.cropPercent > 40 ||
    options.quality < 0.2 ||
    options.quality > 1
  )
    throw new Error("Image settings are outside the supported range.");
  const rotation = ((options.rotation % 360) + 360) % 360;
  if (![0, 90, 180, 270].includes(rotation))
    throw new Error("Use a rotation of 0, 90, 180, or 270 degrees.");
  const cropX = Math.floor((sourceWidth * options.cropPercent) / 100);
  const cropY = Math.floor((sourceHeight * options.cropPercent) / 100);
  const cropWidth = Math.max(1, sourceWidth - cropX * 2);
  const cropHeight = Math.max(1, sourceHeight - cropY * 2);
  const rotated = rotation === 90 || rotation === 270;
  const naturalWidth = rotated ? cropHeight : cropWidth;
  const naturalHeight = rotated ? cropWidth : cropHeight;
  const width = Math.round(options.width || naturalWidth);
  const height = options.keepRatio
    ? Math.max(1, Math.round((width * naturalHeight) / naturalWidth))
    : Math.round(options.height || naturalHeight);
  if (
    width < 1 ||
    height < 1 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 40_000_000
  )
    throw new Error(
      "Output must be at most 8192 pixels per edge and 40 megapixels. Use the resize tool for larger images.",
    );
  return {
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    width,
    height,
    rotation,
    rotated,
  };
}

export function drawImage(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  geometry: ImageGeometry,
  options: ImageOptions,
): void {
  const {
    width,
    height,
    rotation,
    rotated,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
  } = geometry;
  if (options.format === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.save();
  context.translate(width / 2, height / 2);
  context.rotate((rotation * Math.PI) / 180);
  const drawWidth = rotated ? height : width;
  const drawHeight = rotated ? width : height;
  context.drawImage(
    source,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    -drawWidth / 2,
    -drawHeight / 2,
    drawWidth,
    drawHeight,
  );
  context.restore();
  if (options.watermark.trim()) {
    const size = Math.max(10, Math.min(80, Math.round(width / 24)));
    const padding = Math.min(size, width / 10, height / 10);
    context.font = "600 " + size + "px sans-serif";
    context.textAlign = "right";
    context.textBaseline = "bottom";
    context.lineWidth = Math.max(1, size / 12);
    context.strokeStyle = "rgba(0, 0, 0, 0.55)";
    context.fillStyle = "rgba(255, 255, 255, 0.88)";
    context.strokeText(
      options.watermark,
      width - padding,
      height - padding,
      width - padding * 2,
    );
    context.fillText(
      options.watermark,
      width - padding,
      height - padding,
      width - padding * 2,
    );
  }
}
