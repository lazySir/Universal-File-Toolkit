interface ImageOptions {
  format: "image/png" | "image/jpeg" | "image/webp";
  quality: number;
  width: number;
  height: number;
  keepRatio: boolean;
  rotation: number;
  cropPercent: number;
  watermark: string;
}

self.onmessage = async (
  event: MessageEvent<{ file: Blob; options: ImageOptions }>,
) => {
  try {
    if (typeof OffscreenCanvas === "undefined")
      throw new Error("OffscreenCanvas is not supported.");
    const bitmap = await createImageBitmap(event.data.file);
    try {
      const { options } = event.data;
      const sourceWidth = bitmap.width;
      const sourceHeight = bitmap.height;
      if (sourceWidth * sourceHeight > 40_000_000)
        throw new Error(
          "Image dimensions exceed the 40 megapixel safety limit.",
        );

      const crop = Math.max(0, Math.min(40, options.cropPercent)) / 100;
      const cropX = Math.floor(sourceWidth * crop);
      const cropY = Math.floor(sourceHeight * crop);
      const cropWidth = Math.max(1, sourceWidth - cropX * 2);
      const cropHeight = Math.max(1, sourceHeight - cropY * 2);
      const rotation = ((options.rotation % 360) + 360) % 360;
      const rotated = rotation === 90 || rotation === 270;
      const naturalWidth = rotated ? cropHeight : cropWidth;
      const naturalHeight = rotated ? cropWidth : cropHeight;
      const targetWidth = Math.max(
        1,
        Math.min(8192, Math.round(options.width || naturalWidth)),
      );
      const targetHeight = options.keepRatio
        ? Math.max(1, Math.round((targetWidth * naturalHeight) / naturalWidth))
        : Math.max(
            1,
            Math.min(8192, Math.round(options.height || naturalHeight)),
          );
      if (targetWidth * targetHeight > 40_000_000)
        throw new Error(
          "Output dimensions exceed the 40 megapixel safety limit.",
        );

      const canvas = new OffscreenCanvas(targetWidth, targetHeight);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not create an image canvas.");
      if (options.format === "image/jpeg") {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, targetWidth, targetHeight);
      }
      context.save();
      context.translate(targetWidth / 2, targetHeight / 2);
      context.rotate((rotation * Math.PI) / 180);
      const drawWidth = rotated ? targetHeight : targetWidth;
      const drawHeight = rotated ? targetWidth : targetHeight;
      context.drawImage(
        bitmap,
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
        const size = Math.max(18, Math.min(80, Math.round(targetWidth / 24)));
        context.font = "600 " + size + "px sans-serif";
        context.textAlign = "right";
        context.textBaseline = "bottom";
        context.lineWidth = Math.max(2, size / 12);
        context.strokeStyle = "rgba(0, 0, 0, 0.55)";
        context.fillStyle = "rgba(255, 255, 255, 0.88)";
        context.strokeText(
          options.watermark,
          targetWidth - size,
          targetHeight - size,
        );
        context.fillText(
          options.watermark,
          targetWidth - size,
          targetHeight - size,
        );
      }
      const blob = await canvas.convertToBlob({
        type: options.format,
        quality: options.quality,
      });
      if (blob.type !== options.format)
        throw new Error(
          "This browser cannot export the selected format. Try PNG or JPEG.",
        );
      const buffer = await blob.arrayBuffer();
      self.postMessage(
        { buffer, type: blob.type, width: targetWidth, height: targetHeight },
        [buffer],
      );
    } finally {
      bitmap.close();
    }
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error ? error.message : "Image processing failed.",
    });
  }
};
