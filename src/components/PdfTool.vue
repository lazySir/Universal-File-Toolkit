<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  FileText,
  Upload,
  X,
  Trash2,
  Download,
  Eye,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  ArrowUp,
  ArrowDown,
} from "lucide-vue-next";
import {
  identifyImageType,
  downloadBlob,
  formatFileSize,
  sanitizeFileName,
} from "../lib/files";
import type {
  PdfOperation,
  PdfWorkerRequest,
  PdfWorkerResponse,
} from "../lib/pdf-types";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";

interface LocalFile {
  id: string;
  file: File;
}
interface OutputFile {
  name: string;
  blob: Blob;
}
type Mode = PdfOperation | "preview" | "pdf-to-images";

const props = withDefaults(defineProps<{ tool: string; locale?: string }>(), {
  locale: "zh-CN",
});
const isEnglish = computed(() => props.locale.toLowerCase().startsWith("en"));
const labels = computed(() =>
  isEnglish.value
    ? {
        eyebrow: "PDF WORKSPACE",
        title: "Process PDFs in your browser",
        subtitle: "Your files stay on this device. No upload, no account.",
        local: "Local processing",
        choose: "Choose PDF files",
        chooseImages: "Choose images",
        drop: "Drop files here or browse",
        formats: "PDF up to 50 MB each",
        imageFormats: "PNG or JPEG, up to 50 MB each",
        add: "Add files",
        clear: "Clear all",
        merge: "Merge",
        split: "Split",
        extract: "Extract pages",
        remove: "Delete pages",
        rotate: "Rotate",
        reorder: "Reorder",
        preview: "Preview",
        pdfImages: "PDF to images",
        imagesPdf: "Images to PDF",
        selectPdf: "Select one PDF file",
        selectMany: "Select one or more PDF files",
        selectImages: "Select one or more PNG or JPEG images",
        ranges: "Page numbers or ranges",
        rangesHint:
          "Example: 1-3, 5. Leave blank to split into one file per page.",
        rotateRangeHint: "Leave blank to rotate every page.",
        angle: "Rotation",
        order: "New page order",
        orderHint: "List every page once, e.g. 2, 1, 3.",
        run: "Process file",
        working: "Processing locally…",
        cancel: "Cancel",
        previewLabel: "PDF preview",
        page: "Page",
        of: "of",
        zoom: "Zoom",
        noFiles: "No files selected yet",
        outputs: "Your results",
        download: "Download",
        downloadAll: "Download all",
        done: "Ready",
        errorTitle: "Could not process this file",
        clearError: "Dismiss",
        removeFile: "Remove file",
        reorderHelp: "Use arrows to change file order before merging.",
        previewHelp: "Choose a PDF, then use the page controls to preview it.",
        processingNote:
          "Large PDFs can use significant memory. The task runs in a separate browser worker.",
      }
    : {
        eyebrow: "PDF 工作区",
        title: "在浏览器中处理 PDF",
        subtitle: "文件仅在此设备本地处理，不会上传，也无需注册。",
        local: "本地处理",
        choose: "选择 PDF 文件",
        chooseImages: "选择图片",
        drop: "拖放文件到这里，或点击浏览",
        formats: "每个 PDF 最大 50 MB",
        imageFormats: "PNG 或 JPEG，每个最大 50 MB",
        add: "添加文件",
        clear: "清空全部",
        merge: "合并",
        split: "拆分",
        extract: "提取页面",
        remove: "删除页面",
        rotate: "旋转",
        reorder: "排序",
        preview: "预览",
        pdfImages: "PDF 转图片",
        imagesPdf: "图片转 PDF",
        selectPdf: "选择一个 PDF 文件",
        selectMany: "选择一个或多个 PDF 文件",
        selectImages: "选择一个或多个 PNG 或 JPEG 图片",
        ranges: "页码或范围",
        rangesHint: "例如：1-3, 5。留空表示每页拆成一个文件。",
        rotateRangeHint: "留空表示旋转所有页面。",
        angle: "旋转角度",
        order: "新的页面顺序",
        orderHint: "每页填写一次，例如：2, 1, 3。",
        run: "开始处理",
        working: "正在本地处理…",
        cancel: "取消",
        previewLabel: "PDF 预览",
        page: "第",
        of: "页 / 共",
        zoom: "缩放",
        noFiles: "尚未选择文件",
        outputs: "处理结果",
        download: "下载",
        downloadAll: "逐个下载全部",
        done: "已完成",
        errorTitle: "无法处理此文件",
        clearError: "关闭",
        removeFile: "移除文件",
        reorderHelp: "合并前可用箭头调整文件顺序。",
        previewHelp: "选择 PDF 后，可使用页码控件预览。",
        processingNote:
          "大型 PDF 会占用较多内存。文档处理在独立的浏览器 Worker 中运行。",
      },
);

const modes: { id: Mode; label: string }[] = [
  { id: "merge", label: "merge" },
  { id: "split", label: "split" },
  { id: "extract", label: "extract" },
  { id: "delete", label: "remove" },
  { id: "rotate", label: "rotate" },
  { id: "reorder", label: "reorder" },
  { id: "preview", label: "preview" },
  { id: "pdf-to-images", label: "pdfImages" },
  { id: "images-to-pdf", label: "imagesPdf" },
];
const modeLabel = (mode: Mode) =>
  labels.value[
    modes.find((entry) => entry.id === mode)?.label as keyof typeof labels.value
  ] ?? mode;
const initialMode = (value: string): Mode => {
  const slug = value.toLowerCase().replace(/^pdf-/, "").replace(/-/g, "");
  const map: Record<string, Mode> = {
    merge: "merge",
    split: "split",
    extract: "extract",
    delete: "delete",
    deletepages: "delete",
    rotate: "rotate",
    reorder: "reorder",
    preview: "preview",
    toimage: "pdf-to-images",
    toimages: "pdf-to-images",
    pdfimages: "pdf-to-images",
    imagestopdf: "images-to-pdf",
    imagetopdf: "images-to-pdf",
  };
  return map[slug] ?? "merge";
};

const mode = ref<Mode>(initialMode(props.tool));
const files = ref<LocalFile[]>([]);
const outputs = ref<OutputFile[]>([]);
const ranges = ref("");
const order = ref("");
const angle = ref(90);
const busy = ref(false);
const progress = ref(0);
const progressMessage = ref("");
const error = ref("");
const dragOver = ref(false);
const pageNumber = ref(1);
const pageCount = ref(0);
const zoom = ref(1);
const canvas = ref<HTMLCanvasElement | null>(null);
const workerRef = ref<Worker | null>(null);
const workerCancelRef = ref<(() => void) | null>(null);
const renderTaskRef = ref<RenderTask | null>(null);
const pdfLoadingRef = ref<PDFDocumentLoadingTask | null>(null);
let cachedPdfFile: File | null = null;
let cachedPdfDocument: PDFDocumentProxy | null = null;
let previewRun = 0;
const inputRef = ref<HTMLInputElement | null>(null);

const isImageMode = computed(() => mode.value === "images-to-pdf");
const isMultiPdf = computed(() => mode.value === "merge");
const accept = computed(() =>
  isImageMode.value
    ? "image/png,image/jpeg,.png,.jpg,.jpeg"
    : "application/pdf,.pdf",
);
const requiredFilesText = computed(() =>
  isImageMode.value
    ? labels.value.selectImages
    : isMultiPdf.value
      ? labels.value.selectMany
      : labels.value.selectPdf,
);
const canProcess = computed(
  () =>
    files.value.length > 0 &&
    !busy.value &&
    (mode.value !== "merge" || files.value.length > 1),
);
const activePdf = computed(
  () =>
    files.value.find(
      (entry) =>
        entry.file.type === "application/pdf" ||
        entry.file.name.toLowerCase().endsWith(".pdf"),
    )?.file,
);

watch(
  () => props.tool,
  (value) => {
    mode.value = initialMode(value);
    resetResult();
  },
);
watch(
  () => props.locale,
  () => {
    error.value = "";
  },
);
watch(
  [mode, activePdf],
  async () => {
    pageNumber.value = 1;
    pageCount.value = 0;
    if (mode.value === "preview" && activePdf.value) await renderPreview();
  },
  { flush: "post" },
);
watch([pageNumber, zoom], () => {
  if (mode.value === "preview" && activePdf.value) void renderPreview();
});

function resetResult() {
  outputs.value = [];
  error.value = "";
  progress.value = 0;
}
function isPdf(file: File) {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}
function setMode(next: Mode) {
  cancelWork();
  if ((mode.value === "images-to-pdf") !== (next === "images-to-pdf"))
    files.value = [];
  else if (next !== "merge" && next !== "images-to-pdf")
    files.value = files.value.slice(0, 1);
  mode.value = next;
  resetResult();
  ranges.value = "";
  order.value = "";
  if (next === "preview" && activePdf.value) void renderPreview();
  if (next === "reorder" && activePdf.value) void refreshPageOrder();
}

async function addFiles(list: FileList | File[]) {
  error.value = "";
  const picked = Array.from(list);
  if (files.value.length + picked.length > 20) {
    error.value = isEnglish.value
      ? "Choose no more than 20 files at once."
      : "一次最多选择 20 个文件。";
    return;
  }
  const accepted: LocalFile[] = [];
  for (const file of picked) {
    if (!file.size || file.size > 50 * 1024 * 1024) {
      error.value = isEnglish.value
        ? file.name + " is empty or larger than 50 MB."
        : file.name + " 为空或超过 50 MB。";
      continue;
    }
    if (isImageMode.value) {
      const imageType = await identifyImageType(file);
      if (!["image/png", "image/jpeg"].includes(imageType ?? "")) {
        error.value = isEnglish.value
          ? "Images to PDF currently accepts PNG and JPEG files."
          : "图片转 PDF 目前支持 PNG 和 JPEG 文件。";
        continue;
      }
    } else {
      const header = new TextDecoder().decode(
        await file.slice(0, 1024).arrayBuffer(),
      );
      if (!isPdf(file) || !header.includes("%PDF-")) {
        error.value = isEnglish.value
          ? file.name + " is not a valid PDF."
          : file.name + " 不是有效的 PDF 文件。";
        continue;
      }
    }
    accepted.push({
      id: crypto.randomUUID?.() ?? String(Date.now()) + Math.random(),
      file,
    });
  }
  if (accepted.length)
    files.value =
      isMultiPdf.value || isImageMode.value
        ? [...files.value, ...accepted]
        : [accepted[0]];
  resetResult();
  if (mode.value === "preview") await renderPreview();
  if (mode.value === "reorder") await refreshPageOrder();
}

function removeFile(id: string) {
  files.value = files.value.filter((entry) => entry.id !== id);
  resetResult();
  if (mode.value === "preview" && activePdf.value) void renderPreview();
}
function clearFiles() {
  files.value = [];
  resetResult();
  pageCount.value = 0;
}
function onDrop(event: DragEvent) {
  dragOver.value = false;
  if (event.dataTransfer?.files) void addFiles(event.dataTransfer.files);
}

async function refreshPageOrder() {
  if (!activePdf.value) return;
  try {
    const pdfjs = await pdfjsApi();
    const loading = pdfjs.getDocument({
      data: await activePdf.value.arrayBuffer(),
    });
    const pdf = await loading.promise;
    order.value = Array.from(
      { length: pdf.numPages },
      (_, index) => index + 1,
    ).join(", ");
    await loading.destroy();
  } catch {
    /* Processing will show a clear parser error. */
  }
}

async function runWorker(
  operation: PdfOperation,
  options: PdfWorkerRequest["options"],
) {
  busy.value = true;
  error.value = "";
  outputs.value = [];
  progress.value = 0;
  const worker = new Worker(
    new URL("../workers/pdf.worker.ts", import.meta.url),
    { type: "module" },
  );
  workerRef.value = worker;
  const id = crypto.randomUUID?.() ?? String(Date.now());
  const request: PdfWorkerRequest = {
    id,
    operation,
    files: files.value.map((entry) => entry.file),
    options,
  };
  await new Promise<void>((resolve, reject) => {
    workerCancelRef.value = () =>
      reject(new DOMException("Cancelled", "AbortError"));
    worker.onmessage = (event: MessageEvent<PdfWorkerResponse>) => {
      const response = event.data;
      if (response.id !== id) return;
      if (response.type === "progress") {
        progress.value = response.progress;
        progressMessage.value = response.message;
      }
      if (response.type === "success") {
        outputs.value = response.outputs.map((result) => ({
          name: result.name,
          blob: new Blob([result.buffer], { type: result.mimeType }),
        }));
        resolve();
      }
      if (response.type === "error") reject(new Error(response.message));
    };
    worker.onerror = (event) =>
      reject(
        new Error(event.message || "The PDF worker stopped unexpectedly."),
      );
    worker.postMessage(
      request,
      options.imageBytes?.map((buffer) => buffer) ?? [],
    );
  })
    .catch((reason: unknown) => {
      if (!(reason instanceof DOMException && reason.name === "AbortError"))
        error.value =
          reason instanceof Error
            ? reason.message
            : "The PDF could not be processed.";
    })
    .finally(() => {
      workerCancelRef.value = null;
      worker.terminate();
      if (workerRef.value === worker) workerRef.value = null;
      busy.value = false;
    });
}

async function processPdf() {
  if (!canProcess.value) return;
  resetResult();
  if (mode.value === "pdf-to-images") {
    await renderPdfImages();
    return;
  }
  if (mode.value === "images-to-pdf") {
    await runWorker("images-to-pdf", {
      imageBytes: await Promise.all(
        files.value.map(async ({ file }) => {
          const bytes = await file.arrayBuffer();
          return bytes;
        }),
      ),
    });
    return;
  }
  const operation = mode.value as PdfOperation;
  await runWorker(operation, {
    ranges: ranges.value,
    angle: angle.value,
    order: order.value,
  });
}

function cancelWork() {
  workerCancelRef.value?.();
  workerCancelRef.value = null;
  workerRef.value?.terminate();
  workerRef.value = null;
  renderTaskRef.value?.cancel();
  renderTaskRef.value = null;
  void pdfLoadingRef.value?.destroy();
  pdfLoadingRef.value = null;
  if (busy.value) {
    busy.value = false;
    progress.value = 0;
    progressMessage.value = "";
  }
}

async function pdfjsApi() {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.default;
  return pdfjs;
}

async function renderPreview() {
  const inputPdf = activePdf.value;
  if (!inputPdf || !canvas.value) return;
  const run = ++previewRun;
  renderTaskRef.value?.cancel();
  await pdfLoadingRef.value?.destroy();
  try {
    let pdf = cachedPdfDocument;
    if (!pdf || cachedPdfFile !== inputPdf) {
      await pdfLoadingRef.value?.destroy();
      cachedPdfDocument = null;
      cachedPdfFile = null;
      const pdfjs = await pdfjsApi();
      if (run !== previewRun) return;
      const loadingTask = pdfjs.getDocument({
        data: await inputPdf.arrayBuffer(),
      });
      pdfLoadingRef.value = loadingTask;
      pdf = await loadingTask.promise;
      cachedPdfDocument = pdf;
      cachedPdfFile = inputPdf;
    }
    if (run !== previewRun) return;
    pageCount.value = pdf.numPages;
    const page = await pdf.getPage(Math.min(pageNumber.value, pdf.numPages));
    const viewport = page.getViewport({ scale: zoom.value });
    const target = canvas.value;
    if (!target) return;
    target.width = Math.ceil(viewport.width);
    target.height = Math.ceil(viewport.height);
    const context = target.getContext("2d");
    if (!context)
      throw new Error("Canvas preview is unavailable in this browser.");
    const task = page.render({
      canvas: target,
      canvasContext: context,
      viewport,
    });
    renderTaskRef.value = task;
    await task.promise;
  } catch (reason) {
    if (
      reason instanceof Error &&
      reason.name !== "RenderingCancelledException" &&
      reason.name !== "AbortException"
    )
      error.value = isEnglish.value
        ? "Preview failed. The PDF may be damaged or encrypted."
        : "预览失败。PDF 可能已损坏或设有密码。";
  }
}

async function canvasBlob(target: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    target.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("Image export failed.")),
      "image/png",
    ),
  );
}

async function renderPdfImages() {
  const inputPdf = activePdf.value;
  if (!inputPdf) return;
  busy.value = true;
  error.value = "";
  outputs.value = [];
  progress.value = 0;
  let loading: PDFDocumentLoadingTask | undefined;
  try {
    const pdfjs = await pdfjsApi();
    loading = pdfjs.getDocument({ data: await inputPdf.arrayBuffer() });
    pdfLoadingRef.value = loading;
    const pdf = await loading.promise;
    if (pdf.numPages > 50)
      throw new Error(
        isEnglish.value
          ? "For safety, export is limited to 50 pages at a time."
          : "为保护设备性能，每次最多导出 50 页。",
      );
    const result: OutputFile[] = [];
    for (let index = 1; index <= pdf.numPages; index += 1) {
      if (!busy.value) return;
      const page = await pdf.getPage(index);
      const viewport = page.getViewport({ scale: 1.5 });
      const target = document.createElement("canvas");
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      const context = target.getContext("2d");
      if (!context)
        throw new Error("Canvas export is unavailable in this browser.");
      const render = page.render({
        canvas: target,
        canvasContext: context,
        viewport,
      });
      renderTaskRef.value = render;
      await render.promise;
      result.push({
        name: sanitizeFileName(
          inputPdf.name.replace(/\.pdf$/i, "") +
            "-page-" +
            String(index).padStart(3, "0") +
            ".png",
        ),
        blob: await canvasBlob(target),
      });
      target.width = 0;
      target.height = 0;
      progress.value = Math.round((index / pdf.numPages) * 100);
      progressMessage.value =
        (isEnglish.value ? "Rendering page " : "正在渲染第 ") +
        index +
        " / " +
        pdf.numPages;
    }
    outputs.value = result;
  } catch (reason) {
    if (busy.value)
      error.value =
        reason instanceof Error ? reason.message : "PDF image export failed.";
  } finally {
    await loading?.destroy();
    if (pdfLoadingRef.value === loading) pdfLoadingRef.value = null;
    renderTaskRef.value = null;
    busy.value = false;
  }
}

function moveFile(index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= files.value.length) return;
  const next = [...files.value];
  [next[index], next[target]] = [next[target], next[index]];
  files.value = next;
}
function downloadOutput(output: OutputFile) {
  downloadBlob(output.blob, output.name);
}
async function downloadAll() {
  try {
    const { zipSync } = await import("fflate");
    const archive: Record<string, Uint8Array> = {};
    for (const output of outputs.value) {
      let name = sanitizeFileName(output.name);
      let suffix = 2;
      while (archive[name]) {
        const dot = name.lastIndexOf(".");
        name = name.slice(0, dot) + "-" + suffix++ + name.slice(dot);
      }
      archive[name] = new Uint8Array(await output.blob.arrayBuffer());
    }
    const bytes = zipSync(archive, { level: 0 });
    downloadBlob(
      new Blob([bytes.slice().buffer as ArrayBuffer], {
        type: "application/zip",
      }),
      "pdf-results.zip",
    );
  } catch {
    error.value = isEnglish.value
      ? "Could not package the results. Download each file separately."
      : "无法打包结果，请逐个下载文件。";
  }
}

onBeforeUnmount(() => {
  cancelWork();
  if (canvas.value) {
    canvas.value.width = 0;
    canvas.value.height = 0;
  }
});
</script>

<template>
  <main class="pdf-tool">
    <header class="pdf-heading">
      <div>
        <p class="eyebrow">{{ labels.eyebrow }}</p>
        <h1>{{ labels.title }}</h1>
        <p class="subtitle">{{ labels.subtitle }}</p>
      </div>
      <span class="privacy-badge"
        ><span class="privacy-dot"></span>{{ labels.local }}</span
      >
    </header>

    <nav class="mode-list" :aria-label="isEnglish ? 'PDF tools' : 'PDF 工具'">
      <button
        v-for="entry in modes"
        :key="entry.id"
        type="button"
        class="mode-button"
        :class="{ active: mode === entry.id }"
        @click="setMode(entry.id)"
      >
        {{ modeLabel(entry.id) }}
      </button>
    </nav>

    <div class="work-grid">
      <section class="panel control-panel">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">{{ modeLabel(mode) }}</p>
            <h2>{{ requiredFilesText }}</h2>
          </div>
          <button
            v-if="files.length"
            type="button"
            class="text-button"
            @click="clearFiles"
          >
            <Trash2 :size="16" />{{ labels.clear }}
          </button>
        </div>

        <input
          ref="inputRef"
          class="visually-hidden"
          type="file"
          :accept="accept"
          :multiple="isMultiPdf || isImageMode"
          @change="
            (event) => {
              const input = event.target as HTMLInputElement;
              if (input.files) void addFiles(input.files);
              input.value = '';
            }
          "
        />
        <button
          type="button"
          class="dropzone"
          :class="{ dragging: dragOver }"
          @click="inputRef?.click()"
          @dragover.prevent="dragOver = true"
          @dragleave.prevent="dragOver = false"
          @drop.prevent="onDrop"
          @keydown.enter.prevent="inputRef?.click()"
        >
          <span class="upload-icon"><Upload :size="25" /></span>
          <strong>{{ labels.drop }}</strong>
          <span>{{ isImageMode ? labels.imageFormats : labels.formats }}</span>
          <span class="browse-button"
            ><Upload :size="16" />{{
              isImageMode ? labels.chooseImages : labels.choose
            }}</span
          >
        </button>

        <div
          v-if="files.length"
          class="file-list"
          :aria-label="isEnglish ? 'Selected files' : '已选文件'"
        >
          <div v-for="(entry, index) in files" :key="entry.id" class="file-row">
            <span class="file-icon"><FileText :size="19" /></span>
            <div class="file-meta">
              <span class="file-name" :title="entry.file.name">{{
                entry.file.name
              }}</span><span class="file-size">{{
                formatFileSize(entry.file.size)
              }}</span>
            </div>
            <div v-if="isMultiPdf" class="order-controls">
              <button
                type="button"
                :aria-label="isEnglish ? 'Move file up' : '上移文件'"
                :disabled="index === 0"
                @click="moveFile(index, -1)"
              >
                <ArrowUp :size="15" />
              </button>
              <button
                type="button"
                :aria-label="isEnglish ? 'Move file down' : '下移文件'"
                :disabled="index === files.length - 1"
                @click="moveFile(index, 1)"
              >
                <ArrowDown :size="15" />
              </button>
            </div>
            <button
              type="button"
              class="remove-file"
              :aria-label="labels.removeFile + ': ' + entry.file.name"
              @click="removeFile(entry.id)"
            >
              <X :size="17" />
            </button>
          </div>
        </div>
        <p v-else class="empty-line">{{ labels.noFiles }}</p>

        <div
          v-if="
            mode === 'split' ||
            mode === 'extract' ||
            mode === 'delete' ||
            mode === 'rotate'
          "
          class="options"
        >
          <label class="field-label" for="pdf-ranges">{{
            labels.ranges
          }}</label>
          <input
            id="pdf-ranges"
            v-model="ranges"
            class="text-input"
            type="text"
            placeholder="1-3, 5"
          />
          <p class="field-hint">
            {{ mode === "rotate" ? labels.rotateRangeHint : labels.rangesHint }}
          </p>
        </div>
        <div v-if="mode === 'rotate'" class="options compact-options">
          <label class="field-label" for="pdf-angle">{{ labels.angle }}</label>
          <select id="pdf-angle" v-model.number="angle" class="text-input">
            <option :value="90">90°</option>
            <option :value="180">180°</option>
            <option :value="270">270°</option>
          </select>
        </div>
        <div v-if="mode === 'reorder'" class="options">
          <label class="field-label" for="pdf-order">{{ labels.order }}</label>
          <input
            id="pdf-order"
            v-model="order"
            class="text-input"
            type="text"
            placeholder="2, 1, 3"
          />
          <p class="field-hint">{{ labels.orderHint }}</p>
        </div>

        <div class="action-row" v-if="mode !== 'preview'">
          <button
            class="primary-button"
            type="button"
            :disabled="!canProcess"
            @click="processPdf"
          >
            <LoaderCircle v-if="busy" class="spin" :size="18" />
            <span v-else>{{
              mode === "pdf-to-images"
                ? labels.pdfImages
                : mode === "images-to-pdf"
                  ? labels.imagesPdf
                  : labels.run
            }}</span>
          </button>
          <button
            v-if="busy"
            class="secondary-button"
            type="button"
            @click="cancelWork"
          >
            {{ labels.cancel }}
          </button>
        </div>
        <p
          v-if="mode === 'merge' && files.length > 1"
          class="field-hint reorder-tip"
        >
          {{ labels.reorderHelp }}
        </p>
        <p v-if="mode === 'preview'" class="field-hint">
          {{ labels.previewHelp }}
        </p>
        <p v-if="mode !== 'preview'" class="processing-note">
          {{ labels.processingNote }}
        </p>

        <div v-if="busy" class="progress-box" role="status" aria-live="polite">
          <div class="progress-caption">
            <span>{{ progressMessage || labels.working }}</span><strong
              >{{ progress }}%</strong
            >
          </div>
          <div class="progress-track">
            <span :style="{ width: progress + '%' }"></span>
          </div>
        </div>
      </section>

      <section class="panel result-panel">
        <template v-if="mode === 'preview'">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ labels.previewLabel }}</p>
              <h2>{{ labels.previewLabel }}</h2>
            </div>
            <Eye :size="19" class="muted-icon" />
          </div>
          <div v-if="activePdf" class="preview-wrap">
            <div class="preview-toolbar">
              <div class="page-controls">
                <button
                  type="button"
                  :disabled="pageNumber <= 1"
                  :aria-label="isEnglish ? 'Previous page' : '上一页'"
                  @click="pageNumber--"
                >
                  <ChevronLeft :size="17" /></button
                ><span
                  >{{ labels.page }} {{ pageNumber }} {{ labels.of }}
                  {{ pageCount || "—" }}</span
                ><button
                  type="button"
                  :disabled="pageCount > 0 && pageNumber >= pageCount"
                  :aria-label="isEnglish ? 'Next page' : '下一页'"
                  @click="pageNumber++"
                >
                  <ChevronRight :size="17" />
                </button>
              </div>
              <label class="zoom-control"
                ><span>{{ labels.zoom }}</span
                ><select v-model.number="zoom">
                  <option :value="0.75">75%</option>
                  <option :value="1">100%</option>
                  <option :value="1.25">125%</option>
                  <option :value="1.5">150%</option>
                </select></label
              >
            </div>
            <div class="canvas-scroll">
              <canvas
                ref="canvas"
                :aria-label="labels.previewLabel + ' ' + pageNumber"
              ></canvas>
            </div>
          </div>
          <div v-else class="empty-preview">
            <Eye :size="28" /><span>{{ labels.previewHelp }}</span>
          </div>
        </template>
        <template v-else-if="outputs.length">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">{{ labels.done }}</p>
              <h2>{{ labels.outputs }}</h2>
            </div>
            <button
              v-if="outputs.length > 1"
              type="button"
              class="text-button"
              @click="downloadAll"
            >
              <Download :size="16" />{{ labels.downloadAll }}
            </button>
          </div>
          <div class="output-list">
            <div
              v-for="output in outputs"
              :key="output.name"
              class="output-row"
            >
              <span class="file-icon success-icon"
                ><FileText :size="19"
              /></span>
              <div class="file-meta">
                <span class="file-name">{{ output.name }}</span><span
                  class="file-size"
                  >{{ formatFileSize(output.blob.size) }}</span
                >
              </div>
              <button
                class="download-button"
                type="button"
                @click="downloadOutput(output)"
              >
                <Download :size="16" /><span>{{ labels.download }}</span>
              </button>
            </div>
          </div>
        </template>
        <div v-else class="empty-preview">
          <FileText :size="30" /><span>{{
            isEnglish
              ? "Results will appear here when processing is complete."
              : "处理完成后，结果会显示在这里。"
          }}</span>
        </div>
      </section>
    </div>

    <div v-if="error" class="error-banner" role="alert">
      <div>
        <strong>{{ labels.errorTitle }}</strong>
        <p>{{ error }}</p>
      </div>
      <button type="button" :aria-label="labels.clearError" @click="error = ''">
        <X :size="18" />
      </button>
    </div>
  </main>
</template>

<style scoped>
.pdf-tool {
  --pdf-ink: #182230;
  --pdf-muted: #657386;
  --pdf-border: #e3e8ef;
  --pdf-accent: #4b6fe8;
  --pdf-soft: #f5f7fb;
  color: var(--pdf-ink);
}
.pdf-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24px;
  margin: 4px 0 26px;
}
.eyebrow {
  margin: 0 0 7px;
  color: var(--pdf-accent);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
h1,
h2,
p {
  margin-top: 0;
}
.pdf-heading h1 {
  margin: 0;
  font-size: clamp(28px, 4vw, 39px);
  letter-spacing: -0.045em;
  line-height: 1.12;
}
.subtitle {
  margin: 10px 0 0;
  color: var(--pdf-muted);
  font-size: 15px;
}
.privacy-badge {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  color: #21744a;
  background: #eff9f3;
  border: 1px solid #d4efdd;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
}
.privacy-dot {
  width: 7px;
  height: 7px;
  background: #29a665;
  border-radius: 50%;
}
.mode-list {
  display: flex;
  gap: 7px;
  padding: 6px;
  overflow-x: auto;
  background: #f1f4f8;
  border-radius: 13px;
  margin-bottom: 18px;
  scrollbar-width: thin;
}
.mode-button {
  flex: 0 0 auto;
  padding: 9px 12px;
  color: #526174;
  background: transparent;
  border: 0;
  border-radius: 9px;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.mode-button:hover {
  color: var(--pdf-ink);
  background: #fff;
}
.mode-button.active {
  color: #2e53d2;
  background: #fff;
  box-shadow: 0 1px 3px #15233a18;
}
.work-grid {
  display: grid;
  grid-template-columns: minmax(300px, 0.93fr) minmax(340px, 1.07fr);
  gap: 18px;
  align-items: stretch;
}
.panel {
  min-width: 0;
  padding: 22px;
  background: #fff;
  border: 1px solid var(--pdf-border);
  border-radius: 17px;
  box-shadow: 0 8px 25px #20314d08;
}
.panel-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 17px;
}
.panel-heading h2 {
  margin: 0;
  font-size: 17px;
  letter-spacing: -0.02em;
}
.panel-heading .eyebrow {
  margin-bottom: 5px;
}
.text-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 10px;
  color: #607086;
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.text-button:hover {
  color: #d04949;
}
.dropzone {
  display: flex;
  width: 100%;
  min-height: 185px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 19px;
  color: var(--pdf-ink);
  background: #fafbfe;
  border: 1px dashed #b7c5d8;
  border-radius: 14px;
  font: inherit;
  cursor: pointer;
  transition: 0.15s ease;
}
.dropzone:hover,
.dropzone.dragging {
  background: #f4f7ff;
  border-color: var(--pdf-accent);
}
.upload-icon {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  color: #4569e0;
  background: #edf1ff;
  border-radius: 14px;
}
.dropzone strong {
  font-size: 13px;
}
.dropzone > span:not(.upload-icon):not(.browse-button) {
  color: #8591a2;
  font-size: 11px;
}
.browse-button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin-top: 4px;
  padding: 8px 12px;
  color: white;
  background: #4e70e6;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  clip-path: inset(50%);
}
.file-list,
.output-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
.file-row,
.output-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
  padding: 10px;
  background: #fbfcfe;
  border: 1px solid #edf0f4;
  border-radius: 10px;
}
.file-icon {
  display: grid;
  flex: 0 0 auto;
  width: 35px;
  height: 35px;
  place-items: center;
  color: #e34e53;
  background: #fff0f0;
  border-radius: 9px;
}
.file-meta {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}
.file-name {
  overflow: hidden;
  color: #273547;
  font-size: 12px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file-size {
  color: #8a96a6;
  font-size: 11px;
}
.remove-file,
.order-controls button,
.page-controls button {
  display: inline-grid;
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  place-items: center;
  color: #7b8797;
  background: transparent;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
}
.remove-file:hover {
  color: #d34a4a;
  background: #fff0f0;
}
.order-controls {
  display: flex;
}
.order-controls button:disabled,
.page-controls button:disabled {
  color: #c7cdd6;
  cursor: not-allowed;
}
.order-controls button:not(:disabled):hover,
.page-controls button:not(:disabled):hover {
  color: var(--pdf-accent);
  background: #eef2ff;
}
.empty-line {
  margin: 12px 0 0;
  padding: 13px 0 3px;
  color: #a0a9b6;
  text-align: center;
  font-size: 12px;
}
.options {
  margin-top: 18px;
}
.compact-options {
  width: 160px;
}
.field-label {
  display: block;
  margin-bottom: 7px;
  color: #344257;
  font-size: 12px;
  font-weight: 750;
}
.text-input {
  width: 100%;
  min-height: 39px;
  padding: 9px 11px;
  color: #253246;
  background: #fff;
  border: 1px solid #dfe5ed;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  outline: none;
}
.text-input:focus {
  border-color: var(--pdf-accent);
  box-shadow: 0 0 0 3px #4b6fe81b;
}
.field-hint {
  margin: 7px 0 0;
  color: #818d9c;
  font-size: 11px;
  line-height: 1.5;
}
.action-row {
  display: flex;
  gap: 9px;
  margin-top: 19px;
}
.primary-button,
.secondary-button,
.download-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 42px;
  padding: 0 16px;
  border-radius: 9px;
  font: inherit;
  font-size: 13px;
  font-weight: 750;
  cursor: pointer;
}
.primary-button {
  flex: 1;
  color: white;
  background: #4d6fe4;
  border: 1px solid #4d6fe4;
}
.primary-button:hover:not(:disabled) {
  background: #3d5fd0;
}
.primary-button:disabled {
  color: #a5adba;
  background: #e8ebf0;
  border-color: #e8ebf0;
  cursor: not-allowed;
}
.secondary-button {
  color: #556479;
  background: white;
  border: 1px solid #dfe5ed;
}
.processing-note {
  margin: 12px 0 0;
  color: #95a0ae;
  font-size: 10px;
  line-height: 1.5;
}
.reorder-tip {
  margin-top: 9px;
}
.progress-box {
  margin-top: 17px;
}
.progress-caption {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 7px;
  color: #607086;
  font-size: 11px;
}
.progress-track {
  height: 6px;
  overflow: hidden;
  background: #edf0f5;
  border-radius: 99px;
}
.progress-track span {
  display: block;
  height: 100%;
  background: #5474e5;
  border-radius: inherit;
  transition: width 0.2s ease;
}
.result-panel {
  min-height: 380px;
}
.muted-icon {
  color: #8793a4;
}
.preview-wrap {
  border: 1px solid #e8ecf2;
  border-radius: 12px;
  overflow: hidden;
}
.preview-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 11px;
  background: #fbfcfe;
  border-bottom: 1px solid #e8ecf2;
}
.page-controls,
.zoom-control {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #657386;
  font-size: 11px;
}
.page-controls {
  font-weight: 700;
}
.zoom-control select {
  padding: 5px 6px;
  color: #45546a;
  background: #fff;
  border: 1px solid #e2e7ee;
  border-radius: 6px;
  font-size: 11px;
}
.canvas-scroll {
  display: flex;
  max-height: 570px;
  justify-content: center;
  overflow: auto;
  padding: 14px;
  background: #f1f3f6;
}
.canvas-scroll canvas {
  display: block;
  max-width: 100%;
  height: auto;
  background: white;
  box-shadow: 0 3px 12px #24344a21;
}
.empty-preview {
  display: flex;
  min-height: 285px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  color: #9aa5b3;
  text-align: center;
  font-size: 12px;
}
.success-icon {
  color: #248354;
  background: #ebf8ef;
}
.download-button {
  flex: 0 0 auto;
  min-height: 34px;
  padding: 0 10px;
  color: #4566da;
  background: #f1f4ff;
  border: 1px solid #e0e7ff;
  font-size: 11px;
}
.download-button:hover {
  background: #e6ecff;
}
.error-banner {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
  padding: 13px 15px;
  color: #843a3a;
  background: #fff5f5;
  border: 1px solid #ffdada;
  border-radius: 11px;
}
.error-banner strong {
  font-size: 12px;
}
.error-banner p {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
}
.error-banner button {
  align-self: flex-start;
  display: inline-grid;
  width: 28px;
  height: 28px;
  place-items: center;
  color: #9b5a5a;
  background: transparent;
  border: 0;
  cursor: pointer;
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 850px) {
  .work-grid {
    grid-template-columns: 1fr;
  }
  .result-panel {
    min-height: 300px;
  }
}
@media (max-width: 560px) {
  .pdf-heading {
    flex-direction: column;
    gap: 14px;
  }
  .panel {
    padding: 17px;
  }
  .panel-heading {
    align-items: flex-start;
  }
  .download-button span {
    display: none;
  }
  .mode-button {
    padding-inline: 10px;
  }
}
</style>
