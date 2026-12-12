import type { PDFPageProxy } from "pdfjs-dist";
import type { PDFOperatorList } from "pdfjs-dist/types/src/display/api";
import { pdfjsApi } from "./pdfjs-loader";
import { getSafePdfViewport, PDF_RENDER_LIMITS } from "./pdf-runtime";
import type { PdfTask } from "./pdf-runtime";
import type { ConversionPicture, PositionedText } from "./word-document";

type Bounds = [number, number, number, number];
type Viewport = { width: number; height: number; transform: readonly number[] };

function numbers(value: unknown, count: number): number[] | undefined {
  if (
    (!Array.isArray(value) && !ArrayBuffer.isView(value)) ||
    value instanceof DataView
  )
    return undefined;
  const array = value as ArrayLike<number>;
  if (array.length !== count) return undefined;
  const values = Array.from(array);
  return values.every(Number.isFinite) ? values : undefined;
}

function multiply(
  a: number[] | undefined,
  value: unknown,
): number[] | undefined {
  const b = numbers(value, 6);
  if (!a || !b) return undefined;
  const matrix = [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  return matrix.every(Number.isFinite) ? matrix : undefined;
}

function transformedBox(
  bounds: number[],
  matrix: number[] | undefined,
): Bounds | undefined {
  if (!matrix) return undefined;
  const corners = [
    [bounds[0], bounds[1]],
    [bounds[0], bounds[3]],
    [bounds[2], bounds[1]],
    [bounds[2], bounds[3]],
  ].map(([x, y]) => [
    matrix[0] * x + matrix[2] * y + matrix[4],
    matrix[1] * x + matrix[3] * y + matrix[5],
  ]);
  const result: Bounds = [
    Math.min(...corners.map((p) => p[0])),
    Math.min(...corners.map((p) => p[1])),
    Math.max(...corners.map((p) => p[0])),
    Math.max(...corners.map((p) => p[1])),
  ];
  return result.every(Number.isFinite) ? result : undefined;
}

function intersection(a: Bounds, b: Bounds): Bounds | undefined {
  const result: Bounds = [
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
    Math.min(a[2], b[2]),
    Math.min(a[3], b[3]),
  ];
  return result[2] > result[0] && result[3] > result[1] ? result : undefined;
}

function unionArea(bounds: Bounds[]): number {
  const edges = [...new Set(bounds.flatMap((box) => [box[0], box[2]]))].sort(
    (a, b) => a - b,
  );
  let area = 0;
  for (let index = 1; index < edges.length; index++) {
    const left = edges[index - 1],
      right = edges[index];
    const intervals = bounds
      .filter((box) => box[0] < right && box[2] > left)
      .map((box) => [box[1], box[3]])
      .sort((a, b) => a[0] - b[0]);
    let start = 0,
      end = 0,
      height = 0;
    for (const interval of intervals) {
      if (interval[0] > end) {
        height += end - start;
        [start, end] = interval;
      } else end = Math.max(end, interval[1]);
    }
    area += (right - left) * (height + end - start);
  }
  return area;
}

function imageBounds(
  operators: PDFOperatorList,
  ops: Record<string, number>,
  viewport: Viewport,
  allowPageImages = false,
): Bounds[] {
  const bounds: Bounds[] = [];
  let matrix = numbers(viewport.transform, 6);
  let clip: Bounds | undefined = [0, 0, viewport.width, viewport.height];
  let blocked = false;
  const stack: {
    matrix: number[] | undefined;
    clip: Bounds | undefined;
    blocked: boolean;
  }[] = [];
  const add = (imageMatrix: number[] | undefined) => {
    if (blocked || !clip) return;
    const box = transformedBox([0, 0, 1, 1], imageMatrix);
    const visible = box && intersection(box, clip);
    if (visible && visible[2] - visible[0] >= 2 && visible[3] - visible[1] >= 2)
      bounds.push(visible);
  };
  for (let index = 0; index < operators.fnArray.length; index++) {
    const operation = operators.fnArray[index],
      args = operators.argsArray[index] ?? [];
    if (operation === ops.setTextRenderingMode && Number(args[0]) >= 4)
      return [];
    if (
      operation === ops.save ||
      operation === ops.paintFormXObjectBegin ||
      operation === ops.beginGroup
    ) {
      stack.push({ matrix, clip, blocked });
      if (operation === ops.paintFormXObjectBegin) {
        if (args[0] != null) matrix = multiply(matrix, args[0]);
        if (args[1] != null) {
          const box = numbers(args[1], 4);
          const transformed = box && transformedBox(box, matrix);
          clip =
            clip && transformed ? intersection(clip, transformed) : undefined;
        }
      } else if (operation === ops.beginGroup) blocked = true;
    } else if (
      operation === ops.restore ||
      operation === ops.paintFormXObjectEnd ||
      operation === ops.endGroup
    ) {
      const state = stack.pop();
      if (state) ({ matrix, clip, blocked } = state);
      else {
        matrix = undefined;
        clip = undefined;
      }
    } else if (operation === ops.transform) matrix = multiply(matrix, args);
    else if (
      operation === ops.paintImageXObject ||
      operation === ops.paintInlineImageXObject ||
      operation === ops.paintImageMaskXObject
    )
      add(matrix);
    else if (
      operation === ops.paintInlineImageXObjectGroup ||
      operation === ops.paintImageMaskXObjectGroup
    ) {
      // PDF.js packs source pixels into an atlas, but each entry still paints
      // a unit square under its own transform in the current graphics state.
      const images: unknown =
        args[operation === ops.paintInlineImageXObjectGroup ? 1 : 0];
      if (!Array.isArray(images) || images.length > 64) return [];
      for (const image of images) {
        if (!image || typeof image !== "object" || !("transform" in image))
          continue;
        add(multiply(matrix, image.transform));
      }
    } else if (
      operation === ops.paintImageXObjectRepeat ||
      operation === ops.paintImageMaskXObjectRepeat
    ) {
      const mask = operation === ops.paintImageMaskXObjectRepeat;
      const positions = args[mask ? 5 : 3];
      if (
        (Array.isArray(positions) || ArrayBuffer.isView(positions)) &&
        !(positions instanceof DataView)
      ) {
        const array = positions as ArrayLike<number>;
        if (array.length > 128 || array.length % 2 !== 0) return [];
        const offsets = Array.from(array);
        if (!offsets.every(Number.isFinite)) return [];
        for (let offset = 0; offset + 1 < offsets.length; offset += 2)
          add(
            multiply(matrix, [
              args[1],
              mask ? args[2] : 0,
              mask ? args[3] : 0,
              mask ? args[4] : args[2],
              offsets[offset],
              offsets[offset + 1],
            ]),
          );
      }
    }
    if (bounds.length > 64) return [];
  }
  if (!bounds.length) return [];
  const pageArea = viewport.width * viewport.height;
  if (
    !allowPageImages &&
    bounds.some(
      (box) =>
        (box[2] - box[0]) * (box[3] - box[1]) >= pageArea * 0.7 ||
        (box[2] - box[0] >= viewport.width * 0.85 &&
          box[3] - box[1] >= viewport.height * 0.85),
    )
  )
    return [];
  const all = [
    Math.min(...bounds.map((box) => box[0])),
    Math.min(...bounds.map((box) => box[1])),
    Math.max(...bounds.map((box) => box[2])),
    Math.max(...bounds.map((box) => box[3])),
  ];
  if (
    !allowPageImages &&
    all[2] - all[0] >= viewport.width * 0.85 &&
    all[3] - all[1] >= viewport.height * 0.85 &&
    unionArea(bounds) >= pageArea * 0.7
  )
    return [];
  // Overlapping paint operations form one visible illustration, not duplicate crops.
  const merged: Bounds[] = [];
  for (const box of bounds) {
    let current = box;
    for (let index = merged.length - 1; index >= 0; index--) {
      if (!intersection(current, merged[index])) continue;
      const other = merged.splice(index, 1)[0];
      current = [
        Math.min(current[0], other[0]),
        Math.min(current[1], other[1]),
        Math.max(current[2], other[2]),
        Math.max(current[3], other[3]),
      ];
      // Expansion can now touch a region already examined in this pass.
      index = merged.length;
    }
    merged.push(current);
  }
  return merged.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** Render only visible pixels before cropping; never expose raw hidden image data. */
export async function extractPdfPictures(
  page: PDFPageProxy,
  operators: PDFOperatorList,
  viewport: Viewport,
  task: PdfTask,
  budget: { pixels: number; bytes: number },
  textItems?: readonly PositionedText[],
): Promise<ConversionPicture[]> {
  task.assertCurrent();
  if (
    ![viewport.width, viewport.height].every(
      (n) => Number.isFinite(n) && n > 0,
    ) ||
    !numbers(viewport.transform, 6)
  )
    return [];
  const { OPS } = await pdfjsApi();
  task.assertCurrent();
  const body = textItems?.filter((item) => item.text.trim()) ?? [];
  // OCR can find body text inside a scan with wide page margins. Do not insert
  // those letters again as a picture, or duplicate native text laid over images.
  const boxes = imageBounds(
    operators,
    OPS,
    viewport,
    textItems !== undefined && !body.length,
  ).filter(
    (box) =>
      !body.some((item) => {
        if (
          ![item.x, item.y, item.width, item.height].every(Number.isFinite) ||
          item.width <= 0 ||
          item.height <= 0
        )
          return true;
        return (
          box[0] < item.x + item.width &&
          box[2] > item.x &&
          box[1] < item.y + item.height &&
          box[3] > item.y
        );
      }),
  );
  if (!boxes.length) return [];
  const raster = getSafePdfViewport(page, 1.5);
  const rasterWidth = Math.ceil(raster.width),
    rasterHeight = Math.ceil(raster.height);
  const sx = raster.width / viewport.width,
    sy = raster.height / viewport.height;
  const crops = boxes.map((box) => {
    const left = Math.max(0, Math.floor(box[0] * sx)),
      top = Math.max(0, Math.floor(box[1] * sy));
    return {
      left,
      top,
      width: Math.min(rasterWidth, Math.ceil(box[2] * sx)) - left,
      height: Math.min(rasterHeight, Math.ceil(box[3] * sy)) - top,
    };
  });
  const pixels =
    rasterWidth * rasterHeight +
    crops.reduce((sum, crop) => sum + crop.width * crop.height, 0);
  if (
    !Number.isFinite(budget.pixels) ||
    !Number.isFinite(budget.bytes) ||
    budget.pixels < 0 ||
    budget.bytes < 0 ||
    budget.pixels + pixels > PDF_RENDER_LIMITS.maxTotalExportPixels ||
    budget.bytes >= PDF_RENDER_LIMITS.maxExportBytes
  )
    throw new Error(
      "PDF pictures exceed the conversion memory or pixels limit. Select fewer pages.",
    );
  budget.pixels += pixels;
  const canvas = document.createElement("canvas");
  canvas.width = rasterWidth;
  canvas.height = rasterHeight;
  try {
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Canvas conversion is unavailable in this browser.");
    const render = page.render({
      canvas,
      canvasContext: context,
      viewport: raster,
      background: "rgb(255,255,255)",
    });
    const stop = task.onCancel(() => render.cancel());
    try {
      await task.wait(render.promise);
    } finally {
      stop();
    }
    task.assertCurrent();
    const result: ConversionPicture[] = [];
    for (const crop of crops) {
      task.assertCurrent();
      if (crop.width < 2 || crop.height < 2) continue;
      const output = document.createElement("canvas");
      output.width = crop.width;
      output.height = crop.height;
      try {
        const outputContext = output.getContext("2d");
        if (!outputContext)
          throw new Error("Canvas conversion is unavailable in this browser.");
        outputContext.drawImage(
          canvas,
          crop.left,
          crop.top,
          crop.width,
          crop.height,
          0,
          0,
          crop.width,
          crop.height,
        );
        const sampleWidth = Math.min(crop.width, 64),
          sampleHeight = Math.min(crop.height, 64);
        // A fully blank crop can be a hidden OCG or an entirely covered photo.
        const sample = outputContext.getImageData(
          0,
          0,
          sampleWidth,
          sampleHeight,
        ).data;
        let visible = false;
        for (let offset = 0; offset < sample.length; offset += 4)
          if (
            sample[offset] < 250 ||
            sample[offset + 1] < 250 ||
            sample[offset + 2] < 250
          ) {
            visible = true;
            break;
          }
        if (!visible) {
          const full = outputContext.getImageData(
            0,
            0,
            crop.width,
            crop.height,
          ).data;
          for (let offset = 0; offset < full.length; offset += 4)
            if (
              full[offset] < 250 ||
              full[offset + 1] < 250 ||
              full[offset + 2] < 250
            ) {
              visible = true;
              break;
            }
        }
        if (!visible) continue;
        const blob = await task.wait(
          new Promise<Blob>((resolve, reject) =>
            output.toBlob(
              (blob) =>
                blob
                  ? resolve(blob)
                  : reject(new Error("The PDF picture could not be encoded.")),
              "image/png",
            ),
          ),
        );
        task.assertCurrent();
        if (blob.type !== "image/png")
          throw new Error("The PDF picture encoder did not return PNG.");
        budget.bytes += blob.size;
        if (budget.bytes > PDF_RENDER_LIMITS.maxExportBytes)
          throw new Error(
            "PDF pictures exceed the conversion memory limit. Select fewer pages.",
          );
        const bytes = new Uint8Array(await task.wait(blob.arrayBuffer()));
        task.assertCurrent();
        result.push({
          bytes,
          type: "png",
          x: crop.left / sx,
          y: crop.top / sy,
          width: crop.width / sx,
          height: crop.height / sy,
        });
      } finally {
        output.width = 0;
        output.height = 0;
      }
    }
    return result;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
