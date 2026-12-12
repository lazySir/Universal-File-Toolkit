<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { downloadBlob, formatFileSize } from "../lib/files";
import { startSpreadsheetTask } from "../lib/spreadsheet-task";
import { decodeCsvInput, type CsvInputEncoding } from "../lib/csv-encoding";

const props = withDefaults(defineProps<{ tool: string; locale?: string }>(), {
  locale: "zh",
});
const en = computed(() => props.locale === "en");
const file = ref<File | null>(null);
const busy = ref(false);
const error = ref("");
const result = ref("");
const csvEncoding = ref<CsvInputEncoding>("utf-8");
let worker: Worker | undefined;
let requestId = 0;
let cancelTask: (() => void) | undefined;

const copy: Record<string, { zh: string; en: string }> = {
  "excel-csv": { zh: "Excel 转 CSV", en: "Excel to CSV" },
  "csv-excel": { zh: "CSV 转 Excel", en: "CSV to Excel" },
  "excel-json": { zh: "Excel 转 JSON", en: "Excel to JSON" },
  "json-excel": { zh: "JSON 转 Excel", en: "JSON to Excel" },
  "sheet-split": { zh: "拆分工作表", en: "Split worksheets" },
};
const title = computed(
  () =>
    copy[props.tool]?.[en.value ? "en" : "zh"] ??
    (en.value ? "Spreadsheet tools" : "表格工具"),
);
const action = computed(() => props.tool);
const accept = computed(() =>
  props.tool === "csv-excel"
    ? ".csv,text/csv"
    : props.tool === "json-excel"
      ? ".json,application/json"
      : props.tool === "excel-csv" ||
          props.tool === "excel-json" ||
          props.tool === "sheet-split"
        ? ".xlsx,.xls,.csv"
        : ".xlsx,.xls,.csv,.json",
);
const acceptText = computed(() =>
  props.tool === "csv-excel"
    ? "CSV"
    : props.tool === "json-excel"
      ? "JSON"
      : "XLSX, XLS, CSV",
);
const canRun = computed(() => !!file.value && !busy.value);
const hasCsvInput = computed(
  () => props.tool === "csv-excel" || /\.csv$/i.test(file.value?.name ?? ""),
);

function cancel() {
  requestId += 1;
  cancelTask?.();
  cancelTask = undefined;
  worker?.terminate();
  worker = undefined;
  busy.value = false;
}

watch(
  () => props.tool,
  () => {
    cancel();
    file.value = null;
    error.value = "";
    result.value = "";
    csvEncoding.value = "utf-8";
  },
);
onBeforeUnmount(cancel);

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement;
  cancel();
  file.value = input.files?.[0] ?? null;
  input.value = "";
  error.value = "";
  result.value = "";
}

function onDrop(event: DragEvent) {
  const dropped = event.dataTransfer?.files?.[0];
  if (!dropped) return;
  cancel();
  file.value = dropped;
  error.value = "";
  result.value = "";
}

async function run() {
  if (!file.value || busy.value) return;
  const input = file.value;
  const id = ++requestId;
  const selectedAction = action.value;
  const selectedEncoding = csvEncoding.value;
  const extension = input.name.split(".").pop()?.toLowerCase() ?? "";
  const allowed =
    action.value === "csv-excel"
      ? ["csv"]
      : action.value === "json-excel"
        ? ["json"]
        : action.value === "excel-csv" ||
            action.value === "excel-json" ||
            action.value === "sheet-split"
          ? ["xlsx", "xls", "csv"]
          : [];
  if (input.size === 0 || input.size > 50 * 1024 * 1024) {
    error.value = en.value
      ? "Choose a non-empty file smaller than 50 MB."
      : "请选择非空且小于 50 MB 的文件。";
    return;
  }
  if (!allowed.includes(extension)) {
    error.value = en.value
      ? `This tool accepts ${allowed.join(", ").toUpperCase()} files.`
      : `此工具支持 ${allowed.join("、").toUpperCase()} 文件。`;
    return;
  }
  busy.value = true;
  error.value = "";
  result.value = "";
  try {
    let data: ArrayBuffer | string;
    if (extension === "csv")
      data = decodeCsvInput(
        await input.arrayBuffer(),
        selectedEncoding,
        props.locale,
      );
    else if (extension === "json") data = await input.text();
    else {
      const bytes = new Uint8Array(await input.slice(0, 4).arrayBuffer());
      const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
      const isOle =
        bytes[0] === 0xd0 &&
        bytes[1] === 0xcf &&
        bytes[2] === 0x11 &&
        bytes[3] === 0xe0;
      if (!(isZip && extension === "xlsx") && !(isOle && extension === "xls"))
        throw new Error(
          en.value
            ? "The file content does not match its extension."
            : "文件内容与扩展名不匹配。",
        );
      data = await input.arrayBuffer();
    }
    if (id !== requestId) return;
    worker = new Worker(
      new URL("../workers/spreadsheet.worker.ts", import.meta.url),
      { type: "module" },
    );
    const task = startSpreadsheetTask(worker, {
      id,
      action: selectedAction,
      name: input.name,
      data,
    });
    cancelTask = task.cancel;
    const response = await task.promise;
    if (id !== requestId) return;
    if (!response.ok || !response.files?.length)
      throw new Error(
        response.error ??
          (en.value ? "No output was produced." : "未生成输出文件。"),
      );
    for (const output of response.files)
      downloadBlob(new Blob([output.data], { type: output.type }), output.name);
    result.value = en.value
      ? `Done. Downloaded ${response.files.length} file${response.files.length === 1 ? "" : "s"}.`
      : `处理完成，已下载 ${response.files.length} 个文件。`;
  } catch (cause) {
    if (
      id !== requestId ||
      (cause instanceof DOMException && cause.name === "AbortError")
    )
      return;
    error.value =
      cause instanceof Error
        ? cause.message
        : en.value
          ? "Processing failed. Try another file."
          : "处理失败，请尝试其他文件。";
  } finally {
    if (id === requestId) {
      worker?.terminate();
      worker = undefined;
      cancelTask = undefined;
      busy.value = false;
    }
  }
}
</script>

<template>
  <section class="spreadsheet-workbench" :aria-label="title">
    <div class="spreadsheet-intro">
      <div class="spreadsheet-badge">XLSX · CSV · JSON</div>
      <h2>{{ title }}</h2>
      <p>
        {{
          en
            ? "Choose one spreadsheet file. Processing runs locally in a browser worker; no file is uploaded."
            : "选择一个表格文件。所有处理均在浏览器工作线程中本地完成，文件不会上传。"
        }}
      </p>
    </div>
    <label class="spreadsheet-drop" @dragover.prevent @drop.prevent="onDrop">
      <input type="file" :accept="accept" @change="chooseFile" />
      <span class="spreadsheet-file-icon" aria-hidden="true">▤</span>
      <strong>{{
        file?.name ??
        (en
          ? `Drop a file here or browse (${acceptText})`
          : `拖放文件到此处，或点击选择（${acceptText}）`)
      }}</strong>
      <small>{{
        file
          ? formatFileSize(file.size)
          : en
            ? "Maximum file size: 50 MB"
            : "最大文件大小：50 MB"
      }}</small>
    </label>
    <label v-if="hasCsvInput" class="spreadsheet-encoding">
      <span>{{ en ? "CSV input encoding" : "CSV 输入编码" }}</span>
      <select v-model="csvEncoding" :disabled="busy">
        <option value="utf-8">UTF-8</option>
        <option value="gb18030">GB18030 / GBK</option>
      </select>
      <small>{{
        en
          ? "For CSV files saved with a Chinese legacy encoding, choose GB18030 / GBK."
          : "中文旧版 Excel 导出的 CSV 可选择 GB18030 / GBK。"
      }}</small>
    </label>
    <div class="spreadsheet-actions">
      <button
        class="spreadsheet-run"
        type="button"
        :disabled="!canRun"
        @click="run"
      >
        {{
          busy
            ? en
              ? "Processing…"
              : "处理中…"
            : en
              ? "Process and download"
              : "处理并下载"
        }}
      </button>
      <button
        v-if="busy"
        type="button"
        class="spreadsheet-cancel"
        @click="cancel"
      >
        {{ en ? "Cancel" : "取消处理" }}
      </button>
      <span class="spreadsheet-local"
        ><span aria-hidden="true">●</span>
        {{ en ? "Private · local processing" : "隐私保护 · 本地处理" }}</span
      >
    </div>
    <p v-if="error" class="spreadsheet-error" role="alert">{{ error }}</p>
    <p v-if="result" class="spreadsheet-result" role="status">{{ result }}</p>
    <p class="spreadsheet-note">
      {{
        en
          ? "CSV input is preserved as text, including leading zeros and date-like values. CSV exports include a UTF-8 BOM for Excel. CSV/JSON export uses the first worksheet and displayed values; duplicate JSON headers receive numeric suffixes. CSV formula-like text is protected. Limits: 100 sheets, 100,000 rows, 1,000,000 cells, 128 MB expanded workbook. Tasks time out after two minutes."
          : "CSV 输入按文本保留前导零和日期样式内容；导出的 CSV 使用带 BOM 的 UTF-8，便于 Excel 识别中文。CSV/JSON 导出使用首个工作表的显示值，重复 JSON 列名自动编号；CSV 公式样式文本会被保护。限制：100 个工作表、10 万行、100 万单元格及 128 MB 解压体积。任务两分钟后超时，可随时取消。"
      }}
    </p>
  </section>
</template>

<style scoped>
.spreadsheet-workbench {
  display: grid;
  gap: 1.25rem;
  max-width: 52rem;
  margin: 0 auto;
  padding: clamp(1.25rem, 4vw, 2.5rem);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 1.5rem;
  background: var(--surface, #fff);
  box-shadow: 0 16px 48px #172b4d0a;
  color: var(--text, #172b4d);
}
.spreadsheet-intro {
  display: grid;
  gap: 0.5rem;
}
.spreadsheet-intro h2 {
  margin: 0;
  font-size: clamp(1.5rem, 3vw, 2rem);
  letter-spacing: -0.04em;
}
.spreadsheet-intro p,
.spreadsheet-note {
  margin: 0;
  color: var(--muted, #667085);
  line-height: 1.65;
}
.spreadsheet-badge {
  width: max-content;
  border-radius: 99px;
  padding: 0.4rem 0.7rem;
  background: #edf6f1;
  color: #27735a;
  font-size: 0.72rem;
  font-weight: 750;
  letter-spacing: 0.08em;
}
.spreadsheet-drop {
  display: grid;
  justify-items: center;
  gap: 0.6rem;
  min-height: 13rem;
  align-content: center;
  padding: 1.5rem;
  border: 1.5px dashed #b6c8bf;
  border-radius: 1rem;
  background: linear-gradient(140deg, #f8fbf9, #f6f8fb);
  text-align: center;
  cursor: pointer;
}
.spreadsheet-drop:focus-within {
  outline: 3px solid #82c4a3;
}
.spreadsheet-drop input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  overflow: hidden;
}
.spreadsheet-file-icon {
  display: grid;
  place-items: center;
  width: 3rem;
  height: 3rem;
  border-radius: 1rem;
  background: #e6f3eb;
  color: #2f7a5f;
  font-size: 1.5rem;
}
.spreadsheet-drop strong {
  font-size: 0.95rem;
}
.spreadsheet-drop small {
  color: var(--muted, #667085);
}
.spreadsheet-actions {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}
.spreadsheet-encoding {
  display: grid;
  gap: 0.5rem;
}
.spreadsheet-encoding select {
  width: min(100%, 20rem);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 0.7rem;
  padding: 0.7rem;
  background: var(--surface, #fff);
  color: inherit;
  font: inherit;
}
.spreadsheet-encoding small {
  color: var(--muted, #667085);
  line-height: 1.5;
}
.spreadsheet-run {
  border: 0;
  border-radius: 0.8rem;
  padding: 0.85rem 1.2rem;
  background: #205f49;
  color: white;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.spreadsheet-run:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.spreadsheet-cancel {
  border: 1px solid var(--line);
  border-radius: 0.8rem;
  padding: 0.85rem 1.2rem;
  background: var(--surface);
  cursor: pointer;
}
.spreadsheet-local {
  color: #39735c;
  font-size: 0.85rem;
}
.spreadsheet-local span {
  font-size: 0.7rem;
}
.spreadsheet-error,
.spreadsheet-result {
  margin: 0;
  padding: 0.8rem 1rem;
  border-radius: 0.7rem;
}
.spreadsheet-error {
  background: #fff1f0;
  color: #a22822;
}
.spreadsheet-result {
  background: #edf8f0;
  color: #236b48;
}
.spreadsheet-note {
  padding-top: 0.7rem;
  border-top: 1px solid var(--line, #e5e7eb);
  font-size: 0.8rem;
}
@media (max-width: 520px) {
  .spreadsheet-actions {
    align-items: stretch;
    flex-direction: column;
  }
  .spreadsheet-run {
    width: 100%;
  }
}
</style>
