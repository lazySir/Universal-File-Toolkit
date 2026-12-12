<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import {
  downloadBlob,
  formatFileSize,
  replaceFileExtension,
  validateImageFile,
} from "../lib/files";

type ImageFormat = "image/png" | "image/jpeg" | "image/webp";
interface ImageOptions {
  format: ImageFormat;
  quality: number;
  width: number;
  height: number;
  keepRatio: boolean;
  rotation: number;
  cropPercent: number;
  watermark: string;
}

const props = withDefaults(defineProps<{ tool: string; locale?: string }>(), {
  locale: "en",
});
const isZh = computed(() => props.locale.toLowerCase().startsWith("zh"));
const text = computed(() =>
  isZh.value
    ? {
        choose: "选择图片",
        drop: "拖放图片到此处，或点击选择",
        local: "图片只在此浏览器中处理，不会上传。",
        format: "输出格式",
        quality: "质量",
        width: "宽度（像素）",
        height: "高度（像素）",
        ratio: "保持比例",
        rotation: "旋转",
        crop: "裁剪边缘",
        watermark: "水印文字（可选）",
        process: "处理图片",
        processing: "正在本地处理…",
        cancel: "取消",
        download: "下载结果",
        clear: "移除图片",
        original: "原图",
        result: "处理结果",
        file: "文件",
        cropHelp: "从图片四边各裁去此比例",
        done: "处理完成",
        canceled: "已取消。",
        workerFallback: "此浏览器不支持后台画布，已在当前页面处理。",
        error: "处理失败",
        output: "输出",
        downloadText: "下载图片",
        unsupported: "浏览器不支持此格式，请改用 PNG 或 JPEG。",
        gifNote: "GIF 导出为静态图片，只保留首帧。",
      }
    : {
        choose: "Choose image",
        drop: "Drop an image here, or click to browse",
        local: "Your image stays in this browser and is never uploaded.",
        format: "Output format",
        quality: "Quality",
        width: "Width (px)",
        height: "Height (px)",
        ratio: "Keep aspect ratio",
        rotation: "Rotation",
        crop: "Crop edges",
        watermark: "Watermark text (optional)",
        process: "Process image",
        processing: "Processing locally…",
        cancel: "Cancel",
        download: "Download result",
        clear: "Remove image",
        original: "Original",
        result: "Result",
        file: "File",
        cropHelp: "Crop this percentage from each edge",
        done: "Ready to download",
        canceled: "Processing cancelled.",
        workerFallback:
          "Background canvas is unavailable; processing on this page.",
        error: "Processing failed",
        output: "Output",
        downloadText: "Download image",
        unsupported:
          "This format is unavailable in your browser. Try PNG or JPEG.",
        gifNote: "GIF exports as a still image using its first frame.",
      },
);

const file = ref<File | null>(null);
const previewUrl = ref("");
const resultUrl = ref("");
const outputBlob = ref<Blob | null>(null);
const error = ref("");
const status = ref("");
const processing = ref(false);
const outputSize = ref(0);
const outputType = ref<ImageFormat>("image/jpeg");
const width = ref(1200);
const height = ref(800);
const quality = ref(82);
const rotation = ref(0);
const cropPercent = ref(0);
const keepRatio = ref(true);
const watermark = ref("");
const activeWorker = ref<Worker | null>(null);
let cancelActiveWorker: (() => void) | null = null;
const imageFormats: { value: ImageFormat; label: string }[] = [
  { value: "image/jpeg", label: "JPEG" },
  { value: "image/png", label: "PNG" },
  { value: "image/webp", label: "WebP" },
];

const isCropTool = computed(() => props.tool === "image-crop");
const isResizeTool = computed(() => props.tool === "image-resize");
const isRotateTool = computed(() => props.tool === "image-rotate");
const isWatermarkTool = computed(() => props.tool === "image-watermark");
const isCompressTool = computed(() => props.tool === "image-compress");
const isConvertTool = computed(() => props.tool === "image-convert");
const toolTitle = computed(() => {
  const en: Record<string, string> = {
    "image-convert": "Convert image format",
    "image-compress": "Compress image",
    "image-crop": "Crop image",
    "image-resize": "Resize image",
    "image-rotate": "Rotate image",
    "image-watermark": "Add image watermark",
  };
  const zh: Record<string, string> = {
    "image-convert": "图片格式转换",
    "image-compress": "图片压缩",
    "image-crop": "图片裁剪",
    "image-resize": "调整图片尺寸",
    "image-rotate": "旋转图片",
    "image-watermark": "添加图片水印",
  };
  return (
    (isZh.value ? zh : en)[props.tool] ??
    (isZh.value ? "图片工具" : "Image tool")
  );
});

function clearObjectUrl(url: string): void {
  if (url) URL.revokeObjectURL(url);
}

async function selectFile(candidate?: File): Promise<void> {
  error.value = "";
  status.value = "";
  outputBlob.value = null;
  clearObjectUrl(resultUrl.value);
  resultUrl.value = "";
  if (!candidate) return;
  const validation = await validateImageFile(candidate);
  if (!validation.valid) {
    error.value = validation.message ?? text.value.error;
    return;
  }
  let decoded: ImageBitmap | undefined;
  try {
    decoded = await createImageBitmap(candidate);
    if (decoded.width * decoded.height > 40_000_000)
      throw new Error("Image dimensions exceed the 40 megapixel safety limit.");
    width.value = decoded.width;
    height.value = decoded.height;
    file.value = candidate;
    clearObjectUrl(previewUrl.value);
    previewUrl.value = URL.createObjectURL(candidate);
  } catch (caught) {
    error.value =
      caught instanceof Error ? caught.message : "Could not decode this image.";
  } finally {
    decoded?.close();
  }
}

function onInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  void selectFile(input.files?.[0]);
  input.value = "";
}

function onDrop(event: DragEvent): void {
  event.preventDefault();
  void selectFile(event.dataTransfer?.files[0]);
}

function setWidth(value: number): void {
  width.value = Math.max(1, Math.min(8192, Math.round(value || 1)));
  if (keepRatio.value && file.value) {
    const image = new Image();
    image.onload = () => {
      height.value = Math.max(
        1,
        Math.round((width.value * image.naturalHeight) / image.naturalWidth),
      );
      URL.revokeObjectURL(image.src);
    };
    image.src = previewUrl.value;
  }
}

function options(): ImageOptions {
  return {
    format: outputType.value,
    quality: quality.value / 100,
    width: width.value,
    height: height.value,
    keepRatio: keepRatio.value,
    rotation: rotation.value,
    cropPercent: isCropTool.value ? cropPercent.value : 0,
    watermark: isWatermarkTool.value ? watermark.value : "",
  };
}

async function processImage(): Promise<Blob> {
  if (!file.value) throw new Error("Choose an image first.");
  const settings = options();
  if (typeof OffscreenCanvas !== "undefined" && typeof Worker !== "undefined") {
    try {
      const result = await processInWorker(file.value, settings);
      return result;
    } catch (caught) {
      if (caught instanceof Error && caught.message === "cancelled")
        throw caught;
      if (
        caught instanceof Error &&
        ![
          "worker-unavailable",
          "Background processing failed.",
          "OffscreenCanvas is not supported.",
        ].includes(caught.message)
      )
        throw caught;
      status.value = text.value.workerFallback;
    }
  } else {
    status.value = text.value.workerFallback;
  }
  return processOnMainThread(file.value, settings);
}

function processInWorker(source: File, settings: ImageOptions): Promise<Blob> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(
        new URL("../workers/image.worker.ts", import.meta.url),
        { type: "module" },
      );
    } catch {
      reject(new Error("worker-unavailable"));
      return;
    }
    activeWorker.value = worker;
    const timeout = window.setTimeout(() => {
      worker.terminate();
      activeWorker.value = null;
      reject(new Error("Image processing timed out. Try a smaller image."));
    }, 120_000);
    const finish = () => {
      window.clearTimeout(timeout);
      worker.terminate();
      if (activeWorker.value === worker) activeWorker.value = null;
      cancelActiveWorker = null;
    };
    cancelActiveWorker = () => {
      finish();
      reject(new Error("cancelled"));
    };
    worker.onmessage = (
      event: MessageEvent<{
        buffer?: ArrayBuffer;
        type?: string;
        error?: string;
      }>,
    ) => {
      finish();
      if (event.data.error) reject(new Error(event.data.error));
      else if (event.data.buffer && event.data.type)
        resolve(new Blob([event.data.buffer], { type: event.data.type }));
      else reject(new Error("Image worker returned an invalid result."));
    };
    worker.onerror = () => {
      finish();
      reject(new Error("Background processing failed."));
    };
    worker.postMessage({ file: source, options: settings });
  });
}

async function processOnMainThread(
  source: File,
  settings: ImageOptions,
): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  try {
    if (bitmap.width * bitmap.height > 12_000_000)
      throw new Error(
        "Background image processing is unavailable for images above 12 megapixels. Try a smaller image or a supported browser.",
      );
    const crop = Math.max(0, Math.min(40, settings.cropPercent)) / 100;
    const cropX = Math.floor(bitmap.width * crop);
    const cropY = Math.floor(bitmap.height * crop);
    const cropWidth = Math.max(1, bitmap.width - cropX * 2);
    const cropHeight = Math.max(1, bitmap.height - cropY * 2);
    const turned = settings.rotation % 180 !== 0;
    const naturalWidth = turned ? cropHeight : cropWidth;
    const naturalHeight = turned ? cropWidth : cropHeight;
    const outputWidth = Math.max(
      1,
      Math.min(8192, Math.round(settings.width || naturalWidth)),
    );
    const outputHeight = settings.keepRatio
      ? Math.max(1, Math.round((outputWidth * naturalHeight) / naturalWidth))
      : Math.max(
          1,
          Math.min(8192, Math.round(settings.height || naturalHeight)),
        );
    if (outputWidth * outputHeight > 40_000_000)
      throw new Error(
        "Output dimensions exceed the 40 megapixel safety limit.",
      );
    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create an image canvas.");
    if (settings.format === "image/jpeg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, outputWidth, outputHeight);
    }
    context.save();
    context.translate(outputWidth / 2, outputHeight / 2);
    context.rotate((settings.rotation * Math.PI) / 180);
    const drawWidth = turned ? outputHeight : outputWidth;
    const drawHeight = turned ? outputWidth : outputHeight;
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
    if (settings.watermark.trim()) {
      const size = Math.max(18, Math.min(80, Math.round(outputWidth / 24)));
      context.font = "600 " + size + "px sans-serif";
      context.textAlign = "right";
      context.textBaseline = "bottom";
      context.lineWidth = Math.max(2, size / 12);
      context.strokeStyle = "rgba(0, 0, 0, 0.55)";
      context.fillStyle = "rgba(255, 255, 255, 0.88)";
      context.strokeText(
        settings.watermark,
        outputWidth - size,
        outputHeight - size,
      );
      context.fillText(
        settings.watermark,
        outputWidth - size,
        outputHeight - size,
      );
    }
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) =>
          value
            ? resolve(value)
            : reject(new Error("The browser could not encode this image.")),
        settings.format,
        settings.quality,
      ),
    );
    if (blob.type !== settings.format) throw new Error(text.value.unsupported);
    return blob;
  } finally {
    bitmap.close();
  }
}

async function run(): Promise<void> {
  if (!file.value || processing.value) return;
  error.value = "";
  status.value = "";
  processing.value = true;
  try {
    const blob = await processImage();
    outputBlob.value = blob;
    outputSize.value = blob.size;
    clearObjectUrl(resultUrl.value);
    resultUrl.value = URL.createObjectURL(blob);
    status.value = text.value.done;
  } catch (caught) {
    if (caught instanceof Error && caught.message === "cancelled")
      status.value = text.value.canceled;
    else
      error.value = caught instanceof Error ? caught.message : text.value.error;
  } finally {
    processing.value = false;
    activeWorker.value = null;
  }
}

function cancel(): void {
  cancelActiveWorker?.();
  activeWorker.value?.terminate();
  cancelActiveWorker = null;
  activeWorker.value = null;
  processing.value = false;
  status.value = text.value.canceled;
}

function save(): void {
  if (!file.value || !outputBlob.value) return;
  const extension =
    outputBlob.value.type.split("/")[1] === "jpeg"
      ? "jpg"
      : outputBlob.value.type.split("/")[1];
  downloadBlob(
    outputBlob.value,
    replaceFileExtension(file.value.name, extension),
  );
}

function removeImage(): void {
  cancel();
  file.value = null;
  outputBlob.value = null;
  error.value = "";
  status.value = "";
  clearObjectUrl(previewUrl.value);
  clearObjectUrl(resultUrl.value);
  previewUrl.value = "";
  resultUrl.value = "";
}

onBeforeUnmount(() => {
  activeWorker.value?.terminate();
  clearObjectUrl(previewUrl.value);
  clearObjectUrl(resultUrl.value);
});
</script>

<template>
  <section class="image-tool" :aria-label="toolTitle">
    <div v-if="!file" class="image-drop" @dragover.prevent @drop="onDrop">
      <input
        id="image-file-input"
        class="image-file-input"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        @change="onInput"
      />
      <label class="image-drop-label" for="image-file-input">
        <span class="image-upload-icon" aria-hidden="true">↑</span>
        <strong>{{ text.drop }}</strong>
        <span class="image-muted">PNG, JPEG, WebP, GIF, BMP · 50 MB</span>
        <span class="image-pick">{{ text.choose }}</span>
      </label>
    </div>

    <template v-else>
      <div class="image-file-row">
        <div class="image-file-icon" aria-hidden="true">▧</div>
        <div class="image-file-meta">
          <strong>{{ file.name }}</strong><span>{{
            formatFileSize(file.size)
          }}</span>
        </div>
        <button class="image-link-button" type="button" @click="removeImage">
          {{ text.clear }}
        </button>
      </div>

      <div class="image-preview-grid">
        <figure>
          <figcaption>{{ text.original }}</figcaption>
          <div class="image-preview">
            <img :src="previewUrl" :alt="text.original" />
          </div>
        </figure>
        <figure v-if="resultUrl">
          <figcaption>
            {{ text.result }} · {{ formatFileSize(outputSize) }}
          </figcaption>
          <div class="image-preview">
            <img :src="resultUrl" :alt="text.result" />
          </div>
        </figure>
      </div>
      <p v-if="file.type === 'image/gif'" class="image-muted">
        {{ text.gifNote }}
      </p>

      <div class="image-options">
        <label
          v-if="
            isConvertTool ||
            isCompressTool ||
            isCropTool ||
            isResizeTool ||
            isRotateTool ||
            isWatermarkTool
          "
        >
          <span>{{ text.format }}</span>
          <select v-model="outputType">
            <option
              v-for="format in imageFormats"
              :key="format.value"
              :value="format.value"
            >
              {{ format.label }}
            </option>
          </select>
        </label>
        <label v-if="isCompressTool || isConvertTool">
          <span>{{ text.quality }} · {{ quality }}%</span>
          <input v-model.number="quality" type="range" min="20" max="100" />
        </label>
        <template v-if="isResizeTool">
          <label
            ><span>{{ text.width }}</span
            ><input
              :value="width"
              type="number"
              min="1"
              max="8192"
              @input="
                setWidth(Number(($event.target as HTMLInputElement).value))
              "
          /></label>
          <label
            ><span>{{ text.height }}</span
            ><input
              v-model.number="height"
              type="number"
              min="1"
              max="8192"
              :disabled="keepRatio"
          /></label>
          <label class="image-check"
            ><input v-model="keepRatio" type="checkbox" /><span>{{
              text.ratio
            }}</span></label
          >
        </template>
        <label v-if="isRotateTool">
          <span>{{ text.rotation }}</span>
          <select v-model.number="rotation">
            <option :value="0">0°</option>
            <option :value="90">90°</option>
            <option :value="180">180°</option>
            <option :value="270">270°</option>
          </select>
        </label>
        <label v-if="isCropTool">
          <span>{{ text.crop }} · {{ cropPercent }}%</span>
          <input v-model.number="cropPercent" type="range" min="0" max="40" />
          <small>{{ text.cropHelp }}</small>
        </label>
        <label v-if="isWatermarkTool" class="image-wide-field">
          <span>{{ text.watermark }}</span><input
            v-model="watermark"
            type="text"
            maxlength="80"
            placeholder="© Your name"
          />
        </label>
      </div>

      <p class="image-privacy">
        <span aria-hidden="true">●</span> {{ text.local }}
      </p>
      <p v-if="error" class="image-message image-error" role="alert">
        {{ text.error }}: {{ error }}
      </p>
      <p v-else-if="status" class="image-message" role="status">{{ status }}</p>
      <div class="image-actions">
        <button
          class="image-primary"
          type="button"
          :disabled="processing"
          @click="run"
        >
          {{ processing ? text.processing : text.process }}
        </button>
        <button
          v-if="processing"
          class="image-secondary"
          type="button"
          @click="cancel"
        >
          {{ text.cancel }}
        </button>
        <button
          v-if="outputBlob"
          class="image-secondary"
          type="button"
          @click="save"
        >
          {{ text.download }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.image-tool {
  display: grid;
  gap: 20px;
  color: var(--text-primary, #182b27);
}
.image-drop {
  border: 1px dashed #b7c9c2;
  border-radius: 22px;
  background: #f8fbf9;
  min-height: 230px;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.image-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.image-drop-label {
  min-height: 230px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
  cursor: pointer;
  text-align: center;
  padding: 24px;
}
.image-drop-label:focus-within,
.image-file-input:focus-visible + .image-drop-label {
  outline: 3px solid #57a989;
  outline-offset: -4px;
}
.image-upload-icon {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: 14px;
  color: #17664e;
  background: #e2f2eb;
  font-size: 24px;
}
.image-muted,
.image-file-meta span,
.image-options small {
  color: #71817b;
  font-size: 13px;
}
.image-pick {
  color: #17664e;
  font-weight: 700;
}
.image-file-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid #e0e9e5;
  border-radius: 14px;
}
.image-file-icon {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: #e8f3ee;
  color: #17664e;
  display: grid;
  place-items: center;
  font-size: 20px;
}
.image-file-meta {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 4px;
}
.image-file-meta strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.image-link-button {
  color: #687a73;
  border: 0;
  background: transparent;
  cursor: pointer;
  padding: 8px;
}
.image-preview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px;
}
.image-preview-grid figure {
  min-width: 0;
  margin: 0;
}
.image-preview-grid figcaption {
  font-size: 13px;
  color: #667871;
  margin: 0 0 8px;
}
.image-preview {
  height: 220px;
  border: 1px solid #e0e9e5;
  border-radius: 14px;
  background: repeating-conic-gradient(#f5f7f6 0% 25%, #fff 0% 50%) 50% / 18px
    18px;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.image-preview img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
.image-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 14px;
}
.image-options label {
  display: grid;
  align-content: start;
  gap: 7px;
  font-size: 13px;
  font-weight: 650;
}
.image-options input:not([type="range"]):not([type="checkbox"]),
.image-options select {
  width: 100%;
  min-height: 42px;
  border: 1px solid #dce6e1;
  border-radius: 10px;
  background: #fff;
  color: inherit;
  padding: 0 11px;
  font: inherit;
}
.image-options input[type="range"] {
  accent-color: #187456;
  width: 100%;
}
.image-options .image-check {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 24px;
}
.image-check input {
  accent-color: #187456;
  width: 16px;
  height: 16px;
}
.image-wide-field {
  grid-column: 1 / -1;
}
.image-privacy {
  margin: 0;
  font-size: 13px;
  color: #61756c;
}
.image-privacy span {
  color: #248760;
  font-size: 9px;
  vertical-align: 2px;
}
.image-message {
  margin: 0;
  font-size: 14px;
  color: #187456;
}
.image-error {
  color: #aa342e;
}
.image-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.image-primary,
.image-secondary {
  min-height: 44px;
  border-radius: 11px;
  padding: 0 17px;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.image-primary {
  border: 0;
  color: white;
  background: #17664e;
}
.image-primary:disabled {
  opacity: 0.6;
  cursor: wait;
}
.image-secondary {
  color: #245a49;
  border: 1px solid #d7e4dd;
  background: white;
}
@media (max-width: 560px) {
  .image-drop,
  .image-drop-label {
    min-height: 190px;
  }
  .image-options {
    grid-template-columns: 1fr;
  }
}
</style>
