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
import {
  createPdfDocumentCache,
  createPdfTaskManager,
  getSafePdfViewport,
  isPdfCancellation,
  validatePdfPageCount,
} from "../lib/pdf-runtime";
import type { PdfTask } from "../lib/pdf-runtime";
import {
  initialPdfMode,
  initialPdfOcrEnabled,
  type PdfMode as Mode,
} from "../lib/pdf-modes";
import { pdfjsApi, pdfDocumentOptions } from "../lib/pdfjs-loader";
import { convertPdf } from "../lib/pdf-conversion";
import PdfWatermarkOptions from "./PdfWatermarkOptions.vue";
import { decodeImage } from "../lib/image";
import { parsePageGroups } from "../lib/pdf-processing";
import {
  getPdfWatermarkPlacements,
  validatePdfWatermarkSettings,
} from "../lib/pdf-watermark";
import { renderPdfWatermarkStamp } from "../lib/pdf-watermark-render";
import type { PdfWatermarkSettings, PdfWatermarkStamp } from "../lib/pdf-types";
import type { PdfWordMode, PdfConversionResult } from "../lib/pdf-conversion";
import type { OcrLanguage } from "../lib/ocr";

interface LocalFile {
  id: string;
  file: File;
}
interface OutputFile {
  name: string;
  blob: Blob;
}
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
        watermark: "Watermark",
        watermarkPreview: "Watermark preview",
        watermarkRangesHint:
          "Leave blank to watermark every page. Example: 1-3, 5.",
        watermarkInvalid:
          "Enter 1–120 characters on one line and check the size, opacity and angle.",
        watermarkTextInvalid: "Enter 1–120 characters on one line.",
        watermarkSizeInvalid: "Choose a font size from 12 to 96 points.",
        watermarkColorInvalid: "Choose a valid text color.",
        watermarkOpacityInvalid: "Choose opacity from 5% to 100%.",
        watermarkAngleInvalid: "Choose an angle from −90° to 90°.",
        watermarkRangeInvalid:
          "Choose page numbers within this document, such as 1-3, 5.",
        watermarkNotSelected: "This page is outside your watermark selection.",
        watermarkUpdating: "Updating watermark preview…",
        reorder: "Reorder",
        preview: "Preview",
        pdfImages: "PDF to images",
        pdfWord: "PDF to Word (DOCX)",
        pdfText: "PDF to text",
        wordMode: "Word conversion mode",
        wordSmart: "Editable paragraphs and pictures (recommended)",
        wordEditable: "Keep layout · positioned text boxes",
        wordReflow: "Easy editing · paragraphs and basic tables",
        wordAppearance: "Keep appearance · page images",
        wordOcrLayout: "OCR · keep graphics (scans)",
        wordOcr: "OCR · text only (approximate layout)",
        ocrLayoutHint:
          "Keeps scan graphics and places editable text where the original letters can be safely removed from a uniform background. Text over complex backgrounds stays in the page image and cannot be edited; some pages may remain entirely images. Positions and fonts are approximate. Review each page against the original.",
        ocrHint:
          "Recognizes text from page images and approximates its position and font size. Scan backgrounds, photos and table borders are not included. Choose Keep appearance to retain the original page. Review recognition errors before using the result.",
        useOcr: "Recognize pages without a text layer (OCR)",
        ocrLanguage: "Recognition language",
        ocrChineseEnglish: "Simplified Chinese + English",
        ocrEnglish: "English",
        ocrLocalHint:
          "Recognition runs on this device. The first use loads recognition resources from this app; file contents are never uploaded. Up to 10 selected pages per OCR conversion.",
        ocrProofread:
          "OCR can misread characters, numbers and reading order. Compare the result with the original and correct errors.",
        ocrConfidence: "OCR model confidence (not accuracy)",
        ocrConfidenceHint:
          "These scores describe the recognition model's confidence, not the percentage of correct text. Check every page against the original.",
        recognizing: "Recognizing page",
        smartHint:
          "Creates editable Word paragraphs, tables and inline pictures. Bordered tables with selectable text can keep blank and merged cells. On scans, local OCR can recover a single ruled table with a slight tilt or tiny gaps in upright borders. Some isolated color charts are kept as pictures. Check for missing figures and changes in pagination.",
        smartRangesHint:
          "Optional: 1-3, 5. Leave blank for all pages. Up to 50 pages; at most 10 pages that need recognition per conversion.",
        smartOcrLocalHint:
          "Text recognition runs on this device only when needed. Choose the language for scans and complex pages. Up to 10 recognized pages per conversion; ordinary text pages do not count toward this limit.",
        editableHint:
          "Positions text boxes over the original graphics to preserve page layout, columns and table borders. Fonts may substitute; tables are not editable Word tables. For scanned text, choose OCR.",
        reflowHint:
          "Rebuilds text as continuous Word paragraphs and recognizes some bordered tables and aligned numeric tables. Text pages omit photos, graphics and original page positions. Page count may change. Scans and pages that cannot be safely reconstructed stay as images. Choose Keep layout for page fidelity.",
        appearanceHint:
          "Places each page as an image in Word, preserving its appearance. Text cannot be edited or searched in this mode.",
        conversionRangesHint:
          "Optional: 1-3, 5. Leave blank for all pages. Up to 50 pages for Word/images, 100 for text per conversion.",
        ocrRangesHint:
          "Optional: 1-3, 5. Leave blank for all pages. With OCR enabled, select no more than 10 pages per conversion, including pages that already contain text.",
        imageType: "Image format",
        imageScale: "Image resolution",
        textHint:
          "Extracts an existing text layer to UTF-8 TXT. Enable OCR to also recognize pages without a text layer.",
        converting: "Converting page",
        conversionNote:
          "Converted locally with page and memory limits. You can cancel at any time. Complex PDFs may need layout adjustments.",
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
        checking: "Checking selected files…",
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
        watermark: "加水印",
        watermarkPreview: "水印预览",
        watermarkRangesHint: "留空为所有页面添加水印，例如：1-3, 5。",
        watermarkInvalid:
          "请输入 1–120 字的单行水印，并检查字号、透明度和角度。",
        watermarkTextInvalid: "请输入 1–120 字的单行水印。",
        watermarkSizeInvalid: "字号需在 12–96 磅之间。",
        watermarkColorInvalid: "请选择有效的文字颜色。",
        watermarkOpacityInvalid: "不透明度需在 5%–100% 之间。",
        watermarkAngleInvalid: "角度需在 −90° 至 90° 之间。",
        watermarkRangeInvalid: "请填写文档内的页码或范围，例如：1-3, 5。",
        watermarkNotSelected: "当前页不在水印页码范围内。",
        watermarkUpdating: "正在更新水印预览…",
        reorder: "排序",
        preview: "预览",
        pdfImages: "PDF 转图片",
        pdfWord: "PDF 转 Word（DOCX）",
        pdfText: "PDF 转文本",
        wordMode: "Word 转换方式",
        wordSmart: "可编辑正文与插图（推荐）",
        wordEditable: "保留排版 · 定位文字框",
        wordReflow: "便于编辑 · 正文与基础表格",
        wordAppearance: "保留外观 · 整页图片",
        wordOcrLayout: "OCR 保留图形（扫描件）",
        wordOcr: "OCR 文字（近似排版 / 仅文字）",
        ocrLayoutHint:
          "保留扫描图形，在均匀背景上可安全清除原文字的区域放入可编辑文字。复杂底图上的文字保留在原图中，无法编辑；部分页面可能整页保留为图片。文字位置和字体为近似恢复，请逐页对照原文检查。",
        ocrHint:
          "从页面图片识别文字，近似恢复文字位置和字号。扫描底图、照片与表格线不包含在结果中；需要保留原样请选择「保留外观」。识别结果可能有误，请逐页校对。",
        useOcr: "自动识别没有文字层的页面（OCR）",
        ocrLanguage: "识别语言",
        ocrChineseEnglish: "简体中文 + 英文",
        ocrEnglish: "英文",
        ocrLocalHint:
          "在本机识别。首次使用会从本站加载识别资源，文件内容不会上传。启用 OCR 后每次最多选择 10 页。",
        ocrProofread:
          "OCR 可能误识别文字、数字和阅读顺序，请对照原文检查并修正。",
        ocrConfidence: "OCR 模型置信度（非准确率）",
        ocrConfidenceHint:
          "分数表示识别模型的置信程度，不代表文字正确的百分比，请逐页对照原文校对。",
        recognizing: "正在识别页面",
        smartHint:
          "优先使用 PDF 原文生成可编辑的 Word 正文和表格，并插入可单独提取的图片。原文表格可保留空白格和合并单元格。扫描页在本机识别。可尝试还原单张轻微倾斜的规则表格，也能处理端正表格上的细小断线。部分独立的彩色图表会保留为图片。请检查是否漏图，版式和页数可能改变。",
        smartRangesHint:
          "可选，例如 1-3, 5。留空转换全部页面。每次最多 50 页，其中需要识别文字的页面最多 10 页。",
        smartOcrLocalHint:
          "仅在需要时在本机识别文字，文件内容不会上传。此处选择扫描页和复杂页面的识别语言；每次最多识别 10 页，普通文字页不占用识别页数。",
        editableHint:
          "按原位置放置可编辑文本框，保留图片、分栏位置和表格边框。缺少的字体会被替换；表格不会转换成可编辑的 Word 表格。扫描文字可选择 OCR 识别。",
        reflowHint:
          "将文字重排为可连续编辑的 Word 段落，识别部分有框线的表格和对齐的数字表格。文字页不保留照片、图形和原始位置，页数可能改变。扫描页和无法安全重建的页面保留为图片。需要原始版面请选择「保留排版」。",
        appearanceHint:
          "将每页作为图片放入 Word，尽量保持原始外观。此模式中的文字无法编辑或搜索。",
        conversionRangesHint:
          "可选，例如 1-3, 5。留空转换全部页面。每次 Word / 图片最多 50 页，文本最多 100 页。",
        ocrRangesHint:
          "可选，例如 1-3, 5。留空转换全部页面。启用 OCR 后，每次选择的页面总数最多 10 页，含已有文字层的页面。",
        imageType: "图片格式",
        imageScale: "图片分辨率",
        textHint:
          "将已有文字层提取为 UTF-8 TXT 文件；开启 OCR 可同时识别没有文字层的页面。",
        converting: "正在转换页面",
        conversionNote:
          "在本地逐页转换，设有页数和内存限制，可随时取消。复杂 PDF 的版式仍可能需要手动调整。",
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
        checking: "正在检查所选文件…",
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
  { id: "pdf-to-word", label: "pdfWord" },
  { id: "pdf-to-text", label: "pdfText" },
  { id: "merge", label: "merge" },
  { id: "split", label: "split" },
  { id: "extract", label: "extract" },
  { id: "delete", label: "remove" },
  { id: "rotate", label: "rotate" },
  { id: "watermark", label: "watermark" },
  { id: "reorder", label: "reorder" },
  { id: "preview", label: "preview" },
  { id: "pdf-to-images", label: "pdfImages" },
  { id: "images-to-pdf", label: "imagesPdf" },
];
const modeLabel = (mode: Mode) =>
  labels.value[
    modes.find((entry) => entry.id === mode)?.label as keyof typeof labels.value
  ] ?? mode;
const mode = ref<Mode>(initialPdfMode(props.tool));
const files = ref<LocalFile[]>([]);
const outputs = ref<OutputFile[]>([]);
const ranges = ref("");
const order = ref("");
const angle = ref(90);
const watermark = ref<PdfWatermarkSettings>({
  text: isEnglish.value ? "CONFIDENTIAL" : "仅供参考",
  fontSize: 36,
  color: "#64748b",
  opacity: 0.25,
  angle: 35,
  placement: "center",
});
const watermarkPreviewPending = ref(false);
let watermarkPreviewTimer: ReturnType<typeof setTimeout> | undefined;
let watermarkPreviewRevision = 0;
let watermarkStampKey = "";
let watermarkStampPromise: Promise<PdfWatermarkStamp> | undefined;
const wordMode = ref<PdfWordMode>("smart");
const useOcr = ref(initialPdfOcrEnabled(props.tool));
const ocrLanguage = ref<OcrLanguage>("chi_sim+eng");
const imageType = ref<"png" | "jpeg">("png");
const imageScale = ref(1.5);
const warnings = ref<PdfConversionResult["warnings"]>([]);
const ocrPages = ref<NonNullable<PdfConversionResult["ocrPages"]>>([]);
const busy = ref(false);
const validating = ref(false);
const progress = ref(0);
const progressMessage = ref("");
const error = ref("");
const dragOver = ref(false);
const pageNumber = ref(1);
const pageCount = ref(0);
const zoom = ref(1);
const canvas = ref<HTMLCanvasElement | null>(null);
const processingTasks = createPdfTaskManager();
const previewTasks = createPdfTaskManager();
const pageOrderTasks = createPdfTaskManager();
const previewDocuments = createPdfDocumentCache<PDFDocumentProxy, File>(
  async (file) => {
    const pdfjs = await pdfjsApi();
    return pdfjs.getDocument(pdfDocumentOptions(await file.arrayBuffer()));
  },
);
let previousPreviewRender: RenderTask | null = null;
let inputRevision = 0;
const inputRef = ref<HTMLInputElement | null>(null);

const isImageMode = computed(() => mode.value === "images-to-pdf");
const hasPreview = computed(() =>
  ["preview", "watermark"].includes(mode.value),
);
const watermarkFieldErrors = computed(() => {
  const errors = {
    text: "",
    fontSize: "",
    color: "",
    opacity: "",
    angle: "",
    ranges: "",
  };
  if (mode.value !== "watermark") return errors;
  const settings = watermark.value;
  if (
    !settings.text.trim() ||
    Array.from(settings.text.trim()).length > 120 ||
    /[\u0000-\u001f\u007f\u2028\u2029]/u.test(settings.text)
  )
    errors.text = labels.value.watermarkTextInvalid;
  if (
    !Number.isFinite(settings.fontSize) ||
    settings.fontSize < 12 ||
    settings.fontSize > 96
  )
    errors.fontSize = labels.value.watermarkSizeInvalid;
  if (!/^#[0-9a-f]{6}$/i.test(settings.color))
    errors.color = labels.value.watermarkColorInvalid;
  if (
    !Number.isFinite(settings.opacity) ||
    settings.opacity < 0.05 ||
    settings.opacity > 1
  )
    errors.opacity = labels.value.watermarkOpacityInvalid;
  if (
    !Number.isFinite(settings.angle) ||
    settings.angle < -90 ||
    settings.angle > 90
  )
    errors.angle = labels.value.watermarkAngleInvalid;
  if (ranges.value.trim() && pageCount.value) {
    try {
      parsePageGroups(ranges.value, pageCount.value);
    } catch {
      errors.ranges = labels.value.watermarkRangeInvalid;
    }
  }
  return errors;
});
const watermarkError = computed(() => {
  return Object.values(watermarkFieldErrors.value).find(Boolean) ?? "";
});
const watermarkPageSelected = computed(() => {
  if (!ranges.value.trim() || !pageCount.value) return true;
  try {
    return parsePageGroups(ranges.value, pageCount.value)
      .flat()
      .includes(pageNumber.value - 1);
  } catch {
    return false;
  }
});
const isConversion = computed(() =>
  ["pdf-to-word", "pdf-to-text", "pdf-to-images"].includes(mode.value),
);
const ocrEnabled = computed(
  () =>
    (mode.value === "pdf-to-word" &&
      ["smart", "ocr-layout", "ocr"].includes(wordMode.value)) ||
    (mode.value === "pdf-to-text" && useOcr.value),
);
const warningMessages = computed(() =>
  warnings.value
    .filter(
      (warning) =>
        mode.value !== "pdf-to-text" ||
        !["ocr-layout", "ocr-text-only", "ocr-preserved-text"].includes(
          warning.code,
        ),
    )
    .map((warning) => {
      const pages = warning.pages.join(", ");
      if (warning.code === "ocr-table-fallback")
        return isEnglish.value
          ? "The scanned grid on pages " +
              pages +
              " could not be verified. The full-page OCR result was kept. Check for missing text and misplaced values."
          : "第 " +
              pages +
              " 页的扫描表格未能可靠还原，已保留整页识别结果。请对照原件检查漏字和数字错位。";
      if (warning.code === "smart-ocr")
        return isEnglish.value
          ? "Visible text on pages " +
              pages +
              " was recognized locally. Check names, numbers and table cells against the source."
          : "第 " +
              pages +
              " 页已按可见内容在本机识别，请对照原件校对姓名、数字和表格内容。";
      if (warning.code === "reflow-layout" && wordMode.value === "smart")
        return isEnglish.value
          ? "Pages " +
              pages +
              " contain editable paragraphs and basic tables. Separable pictures are inserted inline. Layout, line breaks and page count may change; complex tables and drawings may need adjustment."
          : "第 " +
              pages +
              " 页已转换为可编辑正文与基础表格，可提取的插图单独插入。版式、换行和页数可能改变，复杂表格与图形仍可能需要调整。";
      if (warning.code === "reflow-layout")
        return isEnglish.value
          ? "Pages " +
              pages +
              " were rebuilt as flowing paragraphs and basic tables. Photos, graphics and original text positions on these pages are omitted; table recognition is conservative and page count may change. Review the result against the source."
          : "第 " +
              pages +
              " 页已重排为正文段落与基础表格，未保留这些页面的照片、图形和文字原始位置；表格为保守识别，页数可能改变，请对照原文检查。";
      if (warning.code === "ocr-text-only")
        return isEnglish.value
          ? "Pages " +
              pages +
              " were recognized with OCR. Text positions and font sizes are approximate; scan backgrounds, photos and table borders are not included. Review the recognized text."
          : "第 " +
              pages +
              " 页已通过 OCR 识别，文字位置和字号为近似恢复，未保留扫描底图、照片和表格线，请校对识别文字。";
      if (warning.code === "ocr-layout")
        return isEnglish.value
          ? "Pages " +
              pages +
              " use OCR with scan graphics retained. Editable text replaces only original letters that can be safely removed; its position and font are approximate. Compare the result with the original."
          : "第 " +
              pages +
              " 页已通过 OCR 识别并保留扫描图形，仅在可安全清除原文字的位置放入可编辑文字；文字位置和字体为近似恢复，请对照原文检查。";
      if (warning.code === "ocr-preserved-text")
        return isEnglish.value
          ? "Some text on pages " +
              pages +
              " could not be safely separated from its background and stays in the original page image. That text cannot be edited; a page may remain entirely an image. No duplicate text was added over it."
          : "第 " +
              pages +
              " 页有文字无法与背景安全分离，已保留在原页面图片中，这些文字不可编辑，页面可能整页为图片；未在原文字上叠加识别文字。";
      if (warning.code === "ocr-low-confidence")
        return isEnglish.value
          ? "OCR confidence is low on pages " +
              pages +
              ". Check the recognized text against the original, especially numbers and names."
          : "第 " +
              pages +
              " 页的 OCR 识别可信度较低，请对照原文检查文字，尤其是数字和姓名。";
      if (warning.code === "ocr-empty")
        return isEnglish.value
          ? "OCR found no readable text on pages " +
              pages +
              ". Check their content and image clarity, or try another recognition language."
          : "第 " +
              pages +
              " 页未识别到可读文字，请检查页面内容和清晰度，或尝试其他识别语言。";
      if (warning.code === "layout-fallback")
        return isEnglish.value
          ? "Pages " +
              pages +
              " contain text drawing, clipping, layer visibility, annotations, overlap, positioning or colors that cannot be reliably recreated as editable text. They are kept as images to preserve their appearance; their text is not editable."
          : "第 " +
              pages +
              " 页的文字绘制、裁剪、图层可见性、批注、遮挡关系、位置变换或颜色无法可靠还原为可编辑文字，为保持外观已保留为图片，其中的文字不可编辑。";
      if (mode.value === "pdf-to-text")
        return isEnglish.value
          ? "No text layer on pages " +
              pages +
              ". Their content is absent from TXT; OCR is required."
          : "第 " +
              pages +
              " 页没有文字层，其内容未包含在 TXT 中，需要 OCR 识别。";
      return isEnglish.value
        ? "No editable text on pages " +
            pages +
            ". These pages are kept as images; OCR is required to edit their text."
        : "第 " +
            pages +
            " 页没有可编辑文字，已保留为页面图片；编辑其中的文字需要 OCR。";
    }),
);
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
    !validating.value &&
    !watermarkError.value &&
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
    cancelWork();
    setMode(initialPdfMode(value));
    useOcr.value = initialPdfOcrEnabled(value);
    wordMode.value = "smart";
    ocrLanguage.value = "chi_sim+eng";
    resetResult();
    ranges.value = "";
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
  () => {
    pageNumber.value = 1;
    pageCount.value = 0;
    if (hasPreview.value && activePdf.value) schedulePreview();
    if (mode.value === "reorder" && activePdf.value) void refreshPageOrder();
  },
  { flush: "post" },
);
watch(
  [pageNumber, zoom],
  () => {
    if (hasPreview.value && activePdf.value) schedulePreview();
  },
  { flush: "post" },
);
watch(
  [watermark, ranges],
  () => {
    if (mode.value !== "watermark") return;
    resetResult();
    schedulePreview();
  },
  { deep: true, flush: "post" },
);

function schedulePreview() {
  const revision = ++watermarkPreviewRevision;
  if (watermarkPreviewTimer) clearTimeout(watermarkPreviewTimer);
  previewTasks.cancel();
  watermarkPreviewPending.value =
    mode.value === "watermark" && !!activePdf.value;
  const timer = setTimeout(
    () => {
      if (revision !== watermarkPreviewRevision) return;
      if (watermarkPreviewTimer === timer) watermarkPreviewTimer = undefined;
      if (hasPreview.value && activePdf.value) void renderPreview(revision);
      else watermarkPreviewPending.value = false;
    },
    mode.value === "watermark" ? 120 : 0,
  );
  watermarkPreviewTimer = timer;
}

function getWatermarkStamp(settings: PdfWatermarkSettings) {
  const key = JSON.stringify([
    settings.text,
    settings.fontSize,
    settings.color,
  ]);
  if (!watermarkStampPromise || key !== watermarkStampKey) {
    watermarkStampKey = key;
    watermarkStampPromise = renderPdfWatermarkStamp({ ...settings }).catch(
      (reason) => {
        if (watermarkStampKey === key) watermarkStampPromise = undefined;
        throw reason;
      },
    );
  }
  return watermarkStampPromise;
}

function resetResult() {
  outputs.value = [];
  warnings.value = [];
  ocrPages.value = [];
  error.value = "";
  progress.value = 0;
  progressMessage.value = "";
}
function isPdf(file: File) {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}
function setMode(next: Mode) {
  if (next === mode.value) return;
  cancelWork();
  if ((mode.value === "images-to-pdf") !== (next === "images-to-pdf"))
    files.value = [];
  else if (next !== "merge" && next !== "images-to-pdf")
    files.value = files.value.slice(0, 1);
  mode.value = next;
  resetResult();
  ranges.value = "";
  order.value = "";
  useOcr.value = false;
  wordMode.value = "smart";
}

async function addFiles(list: FileList | File[]) {
  cancelWork();
  const revision = inputRevision;
  const imageMode = isImageMode.value;
  validating.value = true;
  error.value = "";
  try {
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
      if (imageMode) {
        const imageType = await identifyImageType(file);
        if (revision !== inputRevision) return;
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
        if (revision !== inputRevision) return;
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
      if (revision !== inputRevision) return;
    }
    if (revision !== inputRevision) return;
    if (accepted.length)
      files.value =
        isMultiPdf.value || isImageMode.value
          ? [...files.value, ...accepted]
          : [accepted[0]];
    outputs.value = [];
    warnings.value = [];
    ocrPages.value = [];
    progress.value = 0;
    progressMessage.value = "";
  } catch {
    if (revision !== inputRevision) return;
    error.value = isEnglish.value
      ? "The selected file could not be read. Choose it again or try another file."
      : "无法读取所选文件，请重新选择或尝试其他文件。";
  } finally {
    if (revision === inputRevision) validating.value = false;
  }
}

function removeFile(id: string) {
  cancelWork();
  files.value = files.value.filter((entry) => entry.id !== id);
  resetResult();
}
function clearFiles() {
  cancelWork();
  files.value = [];
  resetResult();
  pageCount.value = 0;
}
function onDrop(event: DragEvent) {
  dragOver.value = false;
  if (event.dataTransfer?.files) void addFiles(event.dataTransfer.files);
}

async function refreshPageOrder() {
  const inputPdf = activePdf.value;
  if (!inputPdf) return;
  const task = pageOrderTasks.start();
  let loading: PDFDocumentLoadingTask | undefined;
  try {
    const pdfjs = await task.wait(pdfjsApi());
    const data = await task.wait(inputPdf.arrayBuffer());
    task.assertCurrent();
    loading = pdfjs.getDocument(pdfDocumentOptions(data));
    const cancelLoading = () => {
      void loading?.destroy().catch(() => undefined);
    };
    task.onCancel(cancelLoading);
    const pdf = await task.wait(loading.promise);
    task.assertCurrent();
    validatePdfPageCount(pdf.numPages, "document");
    order.value = Array.from(
      { length: pdf.numPages },
      (_, index) => index + 1,
    ).join(", ");
  } catch (reason) {
    if (task.ownsState() && !isPdfCancellation(reason))
      error.value = pdfErrorMessage(reason);
  } finally {
    void loading?.destroy().catch(() => undefined);
    task.finish();
  }
}

async function runWorker(
  task: PdfTask,
  operation: PdfOperation,
  options: PdfWorkerRequest["options"],
  inputFiles: File[],
) {
  task.assertCurrent();
  const worker = new Worker(
    new URL("../workers/pdf.worker.ts", import.meta.url),
    { type: "module" },
  );
  const cancelWorker = task.onCancel(() => worker.terminate());
  const id = crypto.randomUUID?.() ?? String(Date.now());
  const request: PdfWorkerRequest = {
    id,
    operation,
    files: inputFiles,
    options,
  };
  try {
    return await task.wait(
      new Promise<OutputFile[]>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<PdfWorkerResponse>) => {
          const response = event.data;
          if (!task.isCurrent() || response.id !== id) return;
          if (response.type === "progress") {
            progress.value = response.progress;
            progressMessage.value = response.message;
          }
          if (response.type === "success") {
            resolve(
              response.outputs.map((result) => ({
                name: result.name,
                blob: new Blob([result.buffer], { type: result.mimeType }),
              })),
            );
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
      }),
    );
  } finally {
    cancelWorker();
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  }
}

async function processPdf() {
  if (!canProcess.value) return;
  const task = processingTasks.start(ocrEnabled.value ? 300_000 : undefined);
  const selectedMode = mode.value;
  const inputFiles = files.value.map((entry) => entry.file);
  resetResult();
  busy.value = true;
  try {
    let result: OutputFile[];
    if (
      selectedMode === "pdf-to-word" ||
      selectedMode === "pdf-to-text" ||
      selectedMode === "pdf-to-images"
    ) {
      const conversion = await convertPdf(inputFiles[0], {
        kind:
          selectedMode === "pdf-to-word"
            ? "word"
            : selectedMode === "pdf-to-text"
              ? "text"
              : "images",
        wordMode: wordMode.value,
        ranges: ranges.value,
        imageType: imageType.value,
        scale: imageScale.value,
        ocr: ocrEnabled.value ? { language: ocrLanguage.value } : undefined,
        task,
        onProgress: (percent, current, total) => {
          if (!task.isCurrent()) return;
          progress.value = percent;
          progressMessage.value =
            labels.value.converting + " " + current + " / " + total;
        },
        onOcrProgress: (percent, current, total, overallPercent) => {
          if (!task.isCurrent()) return;
          progress.value = overallPercent;
          progressMessage.value = isEnglish.value
            ? labels.value.recognizing +
              " " +
              current +
              " · " +
              percent +
              "%" +
              " (" +
              total +
              " selected pages)"
            : labels.value.recognizing +
              " " +
              current +
              " · " +
              percent +
              "%" +
              "（本次选择 " +
              total +
              " 页）";
        },
      });
      task.assertCurrent();
      result = conversion.outputs;
      warnings.value = conversion.warnings;
      ocrPages.value = conversion.ocrPages ?? [];
    } else {
      const options: PdfWorkerRequest["options"] = {
        ranges: ranges.value,
        angle: angle.value,
        order: order.value,
      };
      if (selectedMode === "images-to-pdf") {
        options.imageBytes = await task.wait(
          Promise.all(inputFiles.map((file) => file.arrayBuffer())),
        );
      }
      if (selectedMode === "watermark") {
        const settings = { ...watermark.value };
        validatePdfWatermarkSettings(settings);
        const stamp = await task.wait(getWatermarkStamp(settings));
        options.watermark = {
          stamp,
          opacity: settings.opacity,
          angle: settings.angle,
          placement: settings.placement,
        };
      }
      result = await runWorker(
        task,
        selectedMode as PdfOperation,
        options,
        inputFiles,
      );
    }
    task.assertCurrent();
    outputs.value = result;
  } catch (reason) {
    if (task.ownsState() && !isPdfCancellation(reason))
      error.value = pdfErrorMessage(reason);
  } finally {
    if (task.ownsState()) busy.value = false;
    task.finish();
  }
}

function cancelWork() {
  watermarkPreviewRevision += 1;
  if (watermarkPreviewTimer) clearTimeout(watermarkPreviewTimer);
  watermarkPreviewTimer = undefined;
  watermarkPreviewPending.value = false;
  inputRevision += 1;
  validating.value = false;
  processingTasks.cancel();
  previewTasks.cancel();
  pageOrderTasks.cancel();
  previewDocuments.clear();
  if (busy.value) {
    busy.value = false;
    progress.value = 0;
    progressMessage.value = "";
  }
}

function pdfErrorMessage(reason: unknown) {
  const code =
    reason && typeof reason === "object" && "code" in reason
      ? reason.code
      : undefined;
  if (code === "watermark-render")
    return isEnglish.value
      ? "The watermark could not be rendered. Shorten the text or use a smaller size, then try again."
      : "无法绘制水印，请缩短文字或减小字号后重试。";
  if (mode.value === "watermark") {
    const message = reason instanceof Error ? reason.message : "";
    if (/too long|shorten|font size/i.test(message))
      return isEnglish.value
        ? "The watermark is too large for one or more selected pages. Shorten it or reduce the font size."
        : "水印在一个或多个选定页面上过大，请缩短文字或减小字号。";
    if (/userunit|rotation|dimensions|cropbox/i.test(message))
      return isEnglish.value
        ? "One or more selected pages use unsupported PDF geometry. Watermarks support standard page units and right-angle rotation."
        : "一个或多个选定页面使用了暂不支持的页面单位、裁剪尺寸或旋转方式。";
    if (/invalid page range|between 1 and \d+|pdf page range/i.test(message))
      return labels.value.watermarkRangeInvalid;
    if (/png|checksum|chunk|image data/i.test(message))
      return isEnglish.value
        ? "The watermark image could not be validated. Check the text and try again."
        : "无法验证水印图像，请检查水印文字后重试。";
    if (/10000 placements/i.test(message))
      return isEnglish.value
        ? "This document would exceed the 10,000 watermark placement limit. Choose fewer pages or centered placement."
        : "此文档的水印数量将超过 10,000 个上限，请减少页数或改用居中排列。";
    return isEnglish.value
      ? "The PDF could not be watermarked. Try standardizing the document and try again."
      : "无法为此 PDF 添加水印，请另存为标准 PDF 后重试。";
  }
  if (code === "no-text" && ocrEnabled.value)
    return isEnglish.value
      ? "OCR found no readable text. Try a clearer scan, another recognition language or a different page range. To preserve the original page in Word, choose Keep appearance."
      : "OCR 未识别到可读文字，请使用更清晰的扫描件、尝试其他识别语言，或调整页码范围。需要保留原页面时，可选择「保留外观」导出 Word。";
  if (code === "no-text")
    return isEnglish.value
      ? "No text layer was found. For scanned PDFs, choose OCR to recognize editable text, or Keep appearance to preserve the page in Word."
      : "未找到文字层。扫描版 PDF 可选择 OCR 识别文字；需要保留原页面时，可选择「保留外观」导出 Word。";
  if (code === "ocr-page-limit")
    if (mode.value === "pdf-to-word" && wordMode.value === "smart")
      return isEnglish.value
        ? "More than 10 pages need text recognition. Choose a smaller page range and convert in batches. Ordinary text pages can be converted up to 50 pages at a time."
        : "需要识别文字的页面超过 10 页，请缩小页码范围分批转换。普通文字页每次最多可转换 50 页。";
  if (code === "ocr-page-limit")
    return isEnglish.value
      ? "With OCR enabled, select no more than 10 pages per conversion, including pages with an existing text layer. Use page ranges to convert in batches."
      : "启用 OCR 后，每次选择的页面总数最多 10 页，含已有文字层的页面。请填写页码范围分批转换。";
  if (code === "ocr-unavailable")
    return isEnglish.value
      ? "Recognition resources could not be loaded. Check your connection and reload this page. Your file was not uploaded."
      : "无法加载文字识别资源，请检查网络并刷新页面后重试。文件内容未上传。";
  if (code === "ocr-failed")
    return isEnglish.value
      ? "Text recognition failed. Try fewer pages, a clearer scan or another recognition language. You can use Keep appearance to retain the original in Word."
      : "文字识别失败，请减少页数、使用更清晰的扫描件，或尝试其他识别语言。需要保留原样时，可选择「保留外观」导出 Word。";
  if (code === "ocr-result-limit")
    return isEnglish.value
      ? "The recognition result is too large. Try a page with less text or convert a smaller page range."
      : "文字识别结果过大，请尝试文字量较少的页面，或缩小页码范围后重试。";
  if (code === "ocr-invalid-result")
    return isEnglish.value
      ? "The recognition engine returned invalid text positions. Try a clearer scan or another page."
      : "识别引擎返回的文字位置数据无效，请使用更清晰的扫描件，或尝试其他页面。";
  if (code === "page-limit")
    return isEnglish.value
      ? "Choose a smaller page range: up to 50 pages for Word/images or 100 for text per conversion."
      : "请缩小页码范围：每次 Word / 图片最多转换 50 页，文本最多 100 页。";
  if (code === "memory-limit")
    return isEnglish.value
      ? "This conversion exceeds the memory limit. Select fewer pages or a lower image resolution."
      : "此次转换超出内存限制，请减少页面数量或降低图片分辨率。";
  if (reason instanceof Error && reason.name === "PasswordException")
    return isEnglish.value
      ? "This PDF requires a password. Unlock it before converting."
      : "此 PDF 设有密码，请解锁后再转换。";
  if (reason instanceof Error && reason.name === "InvalidPDFException")
    return isEnglish.value
      ? "This PDF is damaged or invalid. Try another file."
      : "此 PDF 已损坏或格式无效，请尝试其他文件。";
  if (reason instanceof Error && reason.name === "TimeoutError")
    return isEnglish.value
      ? "PDF processing timed out. Try a smaller file or fewer pages."
      : "PDF 处理超时，请使用更小的文件或减少页数后重试。";
  return reason instanceof Error
    ? reason.message
    : isEnglish.value
      ? "The PDF could not be processed. Try another file."
      : "无法处理此 PDF，请尝试其他文件。";
}

async function renderPreview(revision = watermarkPreviewRevision) {
  const inputPdf = activePdf.value;
  const target = canvas.value;
  if (!inputPdf || !target) {
    if (revision === watermarkPreviewRevision)
      watermarkPreviewPending.value = false;
    return;
  }
  const task = previewTasks.start();
  let render: RenderTask | undefined;
  try {
    // PDF.js requires the prior render to settle before reusing its canvas.
    if (previousPreviewRender)
      await task.wait(previousPreviewRender.promise.catch(() => undefined));
    const pdf = await task.wait(previewDocuments.get(inputPdf));
    task.assertCurrent();
    validatePdfPageCount(pdf.numPages, "document");
    pageCount.value = pdf.numPages;
    const page = await task.wait(
      pdf.getPage(Math.min(pageNumber.value, pdf.numPages)),
    );
    task.assertCurrent();
    if (mode.value === "watermark" && page.userUnit !== 1)
      throw new Error(
        isEnglish.value
          ? "Watermarks currently support PDFs with standard page units. Export this document as a standard PDF and try again."
          : "水印暂支持标准页面单位，请将此文档另存为标准 PDF 后重试。",
      );
    const viewport = getSafePdfViewport(page, zoom.value);
    target.width = Math.ceil(viewport.width);
    target.height = Math.ceil(viewport.height);
    const context = target.getContext("2d");
    if (!context)
      throw new Error("Canvas preview is unavailable in this browser.");
    render = page.render({
      canvas: target,
      canvasContext: context,
      viewport,
    });
    previousPreviewRender = render;
    const stopRender = task.onCancel(() => render?.cancel());
    await task.wait(render.promise);
    stopRender();
    task.assertCurrent();
    if (
      mode.value === "watermark" &&
      !watermarkError.value &&
      watermarkPageSelected.value
    ) {
      const settings = { ...watermark.value };
      const stamp = await task.wait(getWatermarkStamp(settings));
      const image = await decodeImage(
        new Blob([stamp.bytes], { type: "image/png" }),
        task.signal,
      );
      try {
        task.assertCurrent();
        const scale = viewport.scale;
        const placements = getPdfWatermarkPlacements(
          viewport.width / scale,
          viewport.height / scale,
          stamp.width,
          stamp.height,
          settings.placement,
          settings.angle,
        );
        context.save();
        context.globalAlpha = settings.opacity;
        for (const placement of placements) {
          context.save();
          context.translate(
            placement.centerX * scale,
            placement.centerY * scale,
          );
          context.rotate((-placement.angle * Math.PI) / 180);
          context.drawImage(
            image.source,
            (-placement.width * scale) / 2,
            (-placement.height * scale) / 2,
            placement.width * scale,
            placement.height * scale,
          );
          context.restore();
        }
        context.restore();
      } finally {
        image.close();
      }
    }
  } catch (reason) {
    if (
      revision === watermarkPreviewRevision &&
      task.ownsState() &&
      !isPdfCancellation(reason)
    ) {
      if (reason instanceof Error && reason.name === "TimeoutError")
        previewDocuments.clear();
      error.value =
        mode.value === "watermark" ||
        (reason instanceof Error && reason.name === "TimeoutError")
          ? pdfErrorMessage(reason)
          : isEnglish.value
            ? "Preview failed. The PDF may be damaged or encrypted."
            : "预览失败。PDF 可能已损坏或设有密码。";
    }
  } finally {
    if (
      revision === watermarkPreviewRevision &&
      (task.isCurrent() ||
        (task.ownsState() && task.signal.reason?.name === "TimeoutError"))
    )
      watermarkPreviewPending.value = false;
    if (render) {
      void render.promise
        .catch(() => undefined)
        .then(() => {
          if (previousPreviewRender === render) previousPreviewRender = null;
        });
    }
    task.finish();
  }
}

function moveFile(index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= files.value.length) return;
  const next = [...files.value];
  [next[index], next[target]] = [next[target], next[index]];
  files.value = next;
  resetResult();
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

        <p v-if="validating" class="field-hint" role="status">
          {{ labels.checking }}
        </p>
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
                :disabled="busy || index === 0"
                @click="moveFile(index, -1)"
              >
                <ArrowUp :size="15" />
              </button>
              <button
                type="button"
                :aria-label="isEnglish ? 'Move file down' : '下移文件'"
                :disabled="busy || index === files.length - 1"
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
            mode === 'rotate' ||
            mode === 'watermark' ||
            isConversion
          "
          class="options"
        >
          <label class="field-label" for="pdf-ranges">{{
            labels.ranges
          }}</label>
          <input
            id="pdf-ranges"
            v-model="ranges"
            :disabled="busy"
            :aria-invalid="
              mode === 'watermark' && watermarkFieldErrors.ranges
                ? 'true'
                : undefined
            "
            :aria-describedby="
              mode === 'watermark'
                ? watermarkFieldErrors.ranges
                  ? 'pdf-ranges-error'
                  : 'pdf-ranges-hint'
                : undefined
            "
            @input="resetResult"
            class="text-input"
            type="text"
            placeholder="1-3, 5"
          />
          <p
            class="field-hint"
            :id="mode === 'watermark' ? 'pdf-ranges-hint' : undefined"
          >
            {{
              isConversion
                ? mode === "pdf-to-word" && wordMode === "smart"
                  ? labels.smartRangesHint
                  : ocrEnabled
                    ? labels.ocrRangesHint
                    : labels.conversionRangesHint
                : mode === "watermark"
                  ? labels.watermarkRangesHint
                  : mode === "rotate"
                    ? labels.rotateRangeHint
                    : labels.rangesHint
            }}
          </p>
          <p
            v-if="mode === 'watermark' && watermarkFieldErrors.ranges"
            id="pdf-ranges-error"
            class="field-hint validation-hint"
          >
            {{ watermarkFieldErrors.ranges }}
          </p>
        </div>
        <PdfWatermarkOptions
          v-if="mode === 'watermark'"
          v-model="watermark"
          :errors="watermarkFieldErrors"
          :disabled="busy"
          :english="isEnglish"
        />
        <p
          v-if="watermarkError"
          class="field-hint validation-hint"
          role="alert"
        >
          {{ watermarkError }}
        </p>
        <div v-if="mode === 'pdf-to-word'" class="options">
          <label class="field-label" for="pdf-word-mode">{{
            labels.wordMode
          }}</label>
          <select
            id="pdf-word-mode"
            v-model="wordMode"
            class="text-input"
            :disabled="busy"
            @change="resetResult"
          >
            <option value="smart">{{ labels.wordSmart }}</option>
            <option value="editable">{{ labels.wordEditable }}</option>
            <option value="reflow">{{ labels.wordReflow }}</option>
            <option value="appearance">{{ labels.wordAppearance }}</option>
            <option value="ocr-layout">{{ labels.wordOcrLayout }}</option>
            <option value="ocr">{{ labels.wordOcr }}</option>
          </select>
          <p class="field-hint">
            {{
              wordMode === "smart"
                ? labels.smartHint
                : wordMode === "editable"
                  ? labels.editableHint
                  : wordMode === "reflow"
                    ? labels.reflowHint
                    : wordMode === "ocr-layout"
                      ? labels.ocrLayoutHint
                      : wordMode === "ocr"
                        ? labels.ocrHint
                        : labels.appearanceHint
            }}
          </p>
        </div>
        <div v-if="mode === 'pdf-to-text'" class="options">
          <p class="field-hint">{{ labels.textHint }}</p>
          <label class="ocr-toggle" for="pdf-use-ocr">
            <input
              id="pdf-use-ocr"
              v-model="useOcr"
              type="checkbox"
              :disabled="busy"
              @change="resetResult"
            />
            <span>{{ labels.useOcr }}</span>
          </label>
        </div>
        <div v-if="ocrEnabled" class="options ocr-options">
          <label class="field-label" for="pdf-ocr-language">{{
            labels.ocrLanguage
          }}</label>
          <select
            id="pdf-ocr-language"
            v-model="ocrLanguage"
            class="text-input"
            :disabled="busy"
            @change="resetResult"
          >
            <option value="chi_sim+eng">{{ labels.ocrChineseEnglish }}</option>
            <option value="eng">{{ labels.ocrEnglish }}</option>
          </select>
          <p class="field-hint">
            {{
              wordMode === "smart" && mode === "pdf-to-word"
                ? labels.smartOcrLocalHint
                : labels.ocrLocalHint
            }}
          </p>
          <p class="field-hint">{{ labels.ocrProofread }}</p>
        </div>
        <div v-if="mode === 'pdf-to-images'" class="options">
          <label class="field-label" for="pdf-image-type">{{
            labels.imageType
          }}</label>
          <select
            id="pdf-image-type"
            v-model="imageType"
            class="text-input"
            :disabled="busy"
            @change="resetResult"
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
          </select>
          <label class="field-label resolution-label" for="pdf-image-scale">{{
            labels.imageScale
          }}</label>
          <select
            id="pdf-image-scale"
            v-model.number="imageScale"
            class="text-input"
            :disabled="busy"
            @change="resetResult"
          >
            <option :value="1">72 DPI</option>
            <option :value="1.5">108 DPI</option>
            <option :value="2">144 DPI</option>
          </select>
          <p class="field-hint">
            {{
              isEnglish
                ? "Oversized pages are downscaled to fit the memory limit."
                : "超大页面会自动降低分辨率，以控制内存占用。"
            }}
          </p>
        </div>
        <div v-if="mode === 'rotate'" class="options compact-options">
          <label class="field-label" for="pdf-angle">{{ labels.angle }}</label>
          <select
            id="pdf-angle"
            v-model.number="angle"
            class="text-input"
            :disabled="busy"
            @change="resetResult"
          >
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
            :disabled="busy"
            @input="resetResult"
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
                : mode === "pdf-to-word"
                  ? labels.pdfWord
                  : mode === "pdf-to-text"
                    ? labels.pdfText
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
          {{ isConversion ? labels.conversionNote : labels.processingNote }}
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
        <template v-if="hasPreview">
          <div class="panel-heading">
            <div>
              <p class="eyebrow">
                {{
                  mode === "watermark"
                    ? labels.watermarkPreview
                    : labels.previewLabel
                }}
              </p>
              <h2>
                {{
                  mode === "watermark"
                    ? labels.watermarkPreview
                    : labels.previewLabel
                }}
              </h2>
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
                ><span role="status" aria-live="polite" aria-atomic="true"
                  >{{ labels.page }} {{ pageNumber }} {{ labels.of }}
                  {{ pageCount || "—" }}</span
                ><button
                  type="button"
                  :disabled="pageCount === 0 || pageNumber >= pageCount"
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
                :data-testid="
                  mode === 'watermark' ? 'pdf-watermark-preview' : undefined
                "
                :aria-label="
                  (mode === 'watermark'
                    ? labels.watermarkPreview
                    : labels.previewLabel) +
                  ', ' +
                  labels.page +
                  ' ' +
                  pageNumber
                "
              ></canvas>
            </div>
          </div>
          <div v-else class="empty-preview">
            <Eye :size="28" /><span>{{ labels.previewHelp }}</span>
          </div>
          <p v-if="watermarkPreviewPending" class="field-hint" role="status">
            {{ labels.watermarkUpdating }}
          </p>
          <p
            v-else-if="
              mode === 'watermark' &&
              activePdf &&
              !watermarkPageSelected &&
              !watermarkError
            "
            class="field-hint"
          >
            {{ labels.watermarkNotSelected }}
          </p>
        </template>
        <template v-if="outputs.length">
          <p
            v-if="mode === 'pdf-to-text' && useOcr"
            class="conversion-warning"
            role="status"
          >
            {{ labels.ocrProofread }}
          </p>
          <div
            v-for="message in warningMessages"
            :key="message"
            class="conversion-warning"
            role="status"
          >
            {{ message }}
          </div>
          <section
            v-if="ocrPages.length"
            class="ocr-confidence"
            :aria-label="labels.ocrConfidence"
          >
            <strong>{{ labels.ocrConfidence }}</strong>
            <p class="field-hint">{{ labels.ocrConfidenceHint }}</p>
            <ul class="ocr-score-list">
              <li v-for="page in ocrPages" :key="page.number">
                <span>{{
                  isEnglish
                    ? "Page " + page.number
                    : "第 " + page.number + " 页"
                }}</span>
                <strong>{{ Math.round(page.confidence) }}%</strong>
              </li>
            </ul>
          </section>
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
        <div v-else-if="!hasPreview" class="empty-preview">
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
.ocr-toggle {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 0.9rem;
  line-height: 1.5;
  cursor: pointer;
}
.ocr-toggle input {
  margin-top: 4px;
  accent-color: var(--pdf-accent);
}
.ocr-options {
  padding: 14px;
  border: 1px solid var(--pdf-border);
  border-radius: 12px;
  background: var(--pdf-soft);
}
.ocr-confidence {
  padding: 14px;
  margin-bottom: 18px;
  border: 1px solid var(--pdf-border);
  border-radius: 10px;
  font-size: 13px;
}
.ocr-confidence .field-hint {
  margin-bottom: 10px;
}
.ocr-score-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 8px 18px;
  padding: 0;
  margin: 0;
  list-style: none;
}
.ocr-score-list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.resolution-label {
  margin-top: 14px;
}
.conversion-warning {
  padding: 14px;
  margin-bottom: 18px;
  border: 1px solid #dcb771;
  border-radius: 10px;
  color: var(--pdf-ink);
  background: var(--pdf-soft);
  font-size: 13px;
  line-height: 1.7;
}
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
.validation-hint {
  color: #b43e3e;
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
