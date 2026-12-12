import { drawImage, imageGeometry, type ImageOptions } from "../lib/image";

self.onmessage = async (
  event: MessageEvent<{ file: Blob; options: ImageOptions }>,
) => {
  let bitmap: ImageBitmap | undefined;
  let canvas: OffscreenCanvas | undefined;
  try {
    if (
      typeof OffscreenCanvas === "undefined" ||
      typeof createImageBitmap !== "function"
    )
      throw new Error("Background canvas is unavailable.");
    bitmap = await createImageBitmap(event.data.file);
    const { options } = event.data;
    const geometry = imageGeometry(bitmap.width, bitmap.height, options);
    canvas = new OffscreenCanvas(geometry.width, geometry.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Background canvas is unavailable.");
    drawImage(context, bitmap, geometry, options);
    const blob = await canvas.convertToBlob({
      type: options.format,
      quality: options.quality,
    });
    if (blob.type !== options.format)
      throw new Error(
        "This browser cannot export the selected format. Try PNG or JPEG.",
      );
    const buffer = await blob.arrayBuffer();
    self.postMessage({ buffer, type: blob.type }, [buffer]);
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error ? error.message : "Image processing failed.",
    });
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
