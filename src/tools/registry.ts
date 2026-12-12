import type { Component } from "vue";

export type ToolCategory = "image" | "text" | "pdf" | "spreadsheet";

export interface ToolDefinition {
  id: string;
  category: ToolCategory;
  icon: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  component?: () => Promise<Component>;
  formats: string[];
}

const imageComponent = async () =>
  (await import("../components/ImageTool.vue")).default;
const textComponent = async () =>
  (await import("../components/TextTool.vue")).default;
const spreadsheetComponent = async () =>
  (await import("../components/SpreadsheetTool.vue")).default;
const pdfComponent = async () =>
  (await import("../components/PdfTool.vue")).default;

export const tools: ToolDefinition[] = [
  {
    id: "pdf-to-word",
    category: "pdf",
    icon: "FileText",
    title: { zh: "PDF 转 Word（DOCX）", en: "PDF to Word (DOCX)" },
    description: {
      zh: "转换为可编辑正文与插图，扫描页按需识别文字。",
      en: "Convert to editable paragraphs and pictures, with recognition when needed.",
    },
    component: pdfComponent,
    formats: ["PDF", "DOCX"],
  },
  {
    id: "pdf-ocr",
    category: "pdf",
    icon: "Languages",
    title: { zh: "PDF 文字识别（OCR）", en: "PDF text recognition (OCR)" },
    description: {
      zh: "在本地识别扫描 PDF 中的中英文，导出为 TXT。",
      en: "Recognize scanned Chinese and English PDF text locally and export TXT.",
    },
    component: pdfComponent,
    formats: ["PDF", "OCR", "TXT"],
  },
  {
    id: "pdf-to-text",
    category: "pdf",
    icon: "FileText",
    title: { zh: "PDF 转文本", en: "PDF to text" },
    description: {
      zh: "提取指定页面的文字，下载为 TXT 文件。",
      en: "Extract text from selected PDF pages to a TXT file.",
    },
    component: pdfComponent,
    formats: ["PDF", "TXT"],
  },
  {
    id: "pdf-merge",
    category: "pdf",
    icon: "FileText",
    title: { zh: "PDF 合并", en: "Merge PDFs" },
    description: {
      zh: "按选择顺序合并多个 PDF 文件。",
      en: "Merge multiple PDF files in your chosen order.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-split",
    category: "pdf",
    icon: "FileText",
    title: { zh: "PDF 拆分", en: "Split PDF" },
    description: {
      zh: "按页码范围拆分 PDF。",
      en: "Split a PDF by page ranges.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-extract",
    category: "pdf",
    icon: "FileText",
    title: { zh: "提取 PDF 页面", en: "Extract PDF pages" },
    description: {
      zh: "选择页面导出为新的 PDF。",
      en: "Export selected pages as a new PDF.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-delete",
    category: "pdf",
    icon: "FileText",
    title: { zh: "删除 PDF 页面", en: "Delete PDF pages" },
    description: {
      zh: "移除指定页面并下载结果。",
      en: "Remove selected pages and download the result.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-rotate",
    category: "pdf",
    icon: "RotateCw",
    title: { zh: "旋转 PDF 页面", en: "Rotate PDF pages" },
    description: {
      zh: "旋转一个或多个 PDF 页面。",
      en: "Rotate one or more PDF pages.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-watermark",
    category: "pdf",
    icon: "Stamp",
    title: { zh: "PDF 加水印", en: "Watermark PDF" },
    description: {
      zh: "添加中英文文字水印，支持平铺、透明度和指定页面。",
      en: "Add text watermarks with tiling, opacity and page selection.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-reorder",
    category: "pdf",
    icon: "ArrowDown",
    title: { zh: "PDF 页面排序", en: "Reorder PDF pages" },
    description: {
      zh: "调整 PDF 页面顺序后导出。",
      en: "Set a new page order and export.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-preview",
    category: "pdf",
    icon: "FileText",
    title: { zh: "PDF 预览", en: "Preview PDF" },
    description: {
      zh: "在浏览器中预览 PDF 页面。",
      en: "Preview PDF pages in your browser.",
    },
    component: pdfComponent,
    formats: ["PDF"],
  },
  {
    id: "pdf-to-images",
    category: "pdf",
    icon: "Image",
    title: { zh: "PDF 转图片", en: "PDF to images" },
    description: {
      zh: "将 PDF 页面导出为图片。",
      en: "Export PDF pages as images.",
    },
    component: pdfComponent,
    formats: ["PDF", "PNG"],
  },
  {
    id: "images-to-pdf",
    category: "pdf",
    icon: "FileImage",
    title: { zh: "图片转 PDF", en: "Images to PDF" },
    description: {
      zh: "将多张 PNG 或 JPEG 图片合并为 PDF。",
      en: "Combine PNG or JPEG images into a PDF.",
    },
    component: pdfComponent,
    formats: ["PNG", "JPEG", "PDF"],
  },
  {
    id: "image-convert",
    category: "image",
    icon: "Image",
    title: { zh: "图片格式转换", en: "Convert image format" },
    description: {
      zh: "将图片导出为 PNG、JPEG 或 WebP。",
      en: "Export images as PNG, JPEG, or WebP.",
    },
    component: imageComponent,
    formats: ["PNG", "JPEG", "WebP"],
  },
  {
    id: "image-compress",
    category: "image",
    icon: "Minimize2",
    title: { zh: "图片压缩", en: "Compress images" },
    description: {
      zh: "调整输出质量，减小图片文件体积。",
      en: "Reduce image file size by adjusting output quality.",
    },
    component: imageComponent,
    formats: ["JPEG", "WebP"],
  },
  {
    id: "image-crop",
    category: "image",
    icon: "Crop",
    title: { zh: "图片裁剪", en: "Crop image" },
    description: {
      zh: "设置裁剪区域并下载处理后的图片。",
      en: "Choose a crop area and download the result.",
    },
    component: imageComponent,
    formats: ["PNG", "JPEG", "WebP"],
  },
  {
    id: "image-resize",
    category: "image",
    icon: "Scaling",
    title: { zh: "调整图片尺寸", en: "Resize image" },
    description: {
      zh: "按指定宽高缩放图片。",
      en: "Resize an image to your chosen dimensions.",
    },
    component: imageComponent,
    formats: ["PNG", "JPEG", "WebP"],
  },
  {
    id: "image-rotate",
    category: "image",
    icon: "RotateCw",
    title: { zh: "旋转图片", en: "Rotate image" },
    description: {
      zh: "旋转图片并保存为新文件。",
      en: "Rotate an image and save a new file.",
    },
    component: imageComponent,
    formats: ["PNG", "JPEG", "WebP"],
  },
  {
    id: "image-watermark",
    category: "image",
    icon: "Stamp",
    title: { zh: "图片水印", en: "Image watermark" },
    description: {
      zh: "在图片上添加文字水印。",
      en: "Add a text watermark to an image.",
    },
    component: imageComponent,
    formats: ["PNG", "JPEG", "WebP"],
  },
  {
    id: "json-format",
    category: "text",
    icon: "Braces",
    title: { zh: "JSON 格式化", en: "Format JSON" },
    description: {
      zh: "校验并美化 JSON 数据。",
      en: "Validate and pretty-print JSON data.",
    },
    component: textComponent,
    formats: ["JSON", "TXT"],
  },
  {
    id: "json-minify",
    category: "text",
    icon: "Minimize",
    title: { zh: "JSON 压缩", en: "Minify JSON" },
    description: {
      zh: "移除空白，压缩 JSON 数据。",
      en: "Remove whitespace to compact JSON data.",
    },
    component: textComponent,
    formats: ["JSON", "TXT"],
  },
  {
    id: "base64",
    category: "text",
    icon: "Binary",
    title: { zh: "Base64 编解码", en: "Base64 encode / decode" },
    description: {
      zh: "在文本与 Base64 表示之间转换。",
      en: "Convert between text and Base64.",
    },
    component: textComponent,
    formats: ["TXT"],
  },
  {
    id: "url-codec",
    category: "text",
    icon: "Link2",
    title: { zh: "URL 编解码", en: "URL encode / decode" },
    description: {
      zh: "安全地编码或解码 URL 文本。",
      en: "Encode or decode URL text.",
    },
    component: textComponent,
    formats: ["TXT"],
  },
  {
    id: "text-diff",
    category: "text",
    icon: "GitCompareArrows",
    title: { zh: "文本比较", en: "Compare text" },
    description: {
      zh: "并排查看两段文本的差异。",
      en: "Compare two text snippets side by side.",
    },
    component: textComponent,
    formats: ["TXT"],
  },
  {
    id: "text-dedupe",
    category: "text",
    icon: "ListRestart",
    title: { zh: "文本去重", en: "Remove duplicate lines" },
    description: {
      zh: "移除重复行并保留首次出现顺序。",
      en: "Remove duplicate lines while preserving order.",
    },
    component: textComponent,
    formats: ["TXT"],
  },
  {
    id: "excel-csv",
    category: "spreadsheet",
    icon: "Table2",
    title: { zh: "Excel 转 CSV", en: "Excel to CSV" },
    description: {
      zh: "将工作表导出为 CSV 文件。",
      en: "Export a worksheet as a CSV file.",
    },
    component: spreadsheetComponent,
    formats: ["XLSX", "XLS", "CSV"],
  },
  {
    id: "csv-excel",
    category: "spreadsheet",
    icon: "Table2",
    title: { zh: "CSV 转 Excel", en: "CSV to Excel" },
    description: {
      zh: "将 CSV 数据转换为 Excel 工作簿。",
      en: "Convert CSV data to an Excel workbook.",
    },
    component: spreadsheetComponent,
    formats: ["CSV", "XLSX"],
  },
  {
    id: "excel-json",
    category: "spreadsheet",
    icon: "Braces",
    title: { zh: "Excel 转 JSON", en: "Excel to JSON" },
    description: {
      zh: "将工作表数据转换为 JSON。",
      en: "Convert worksheet data to JSON.",
    },
    component: spreadsheetComponent,
    formats: ["XLSX", "XLS", "JSON"],
  },
  {
    id: "json-excel",
    category: "spreadsheet",
    icon: "Table2",
    title: { zh: "JSON 转 Excel", en: "JSON to Excel" },
    description: {
      zh: "将 JSON 记录导出为 Excel 工作簿。",
      en: "Export JSON records to an Excel workbook.",
    },
    component: spreadsheetComponent,
    formats: ["JSON", "XLSX"],
  },
  {
    id: "sheet-split",
    category: "spreadsheet",
    icon: "FileText",
    title: { zh: "拆分工作表", en: "Split worksheets" },
    description: {
      zh: "将工作簿中的工作表分别导出。",
      en: "Export each worksheet in a workbook separately.",
    },
    component: spreadsheetComponent,
    formats: ["XLSX", "XLS", "ZIP"],
  },
];

export const getTool = (id: string) => tools.find((tool) => tool.id === id);

export const categories: {
  id: ToolCategory;
  icon: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
}[] = [
  {
    id: "pdf",
    icon: "FileText",
    title: { zh: "PDF 工具", en: "PDF tools" },
    description: {
      zh: "预览、整理和转换 PDF 文件。",
      en: "Preview, organize, and convert PDF files.",
    },
  },
  {
    id: "image",
    icon: "Image",
    title: { zh: "图片工具", en: "Image tools" },
    description: {
      zh: "转换、压缩和编辑图片。",
      en: "Convert, compress, and edit images.",
    },
  },
  {
    id: "spreadsheet",
    icon: "Table2",
    title: { zh: "表格工具", en: "Spreadsheet tools" },
    description: {
      zh: "处理 CSV 与电子表格数据。",
      en: "Work with CSV and spreadsheet data.",
    },
  },
  {
    id: "text",
    icon: "Braces",
    title: { zh: "文本与开发者工具", en: "Text & developer tools" },
    description: {
      zh: "处理常见文本和数据格式。",
      en: "Transform common text and data formats.",
    },
  },
];
