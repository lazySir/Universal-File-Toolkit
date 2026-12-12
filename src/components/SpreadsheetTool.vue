<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { downloadBlob, formatFileSize } from "../lib/files";

const props = withDefaults(defineProps<{ tool: string; locale?: string }>(), {
  locale: "zh",
});
const en = computed(() => props.locale === "en");
const file = ref<File | null>(null);
const busy = ref(false);
const error = ref("");
const result = ref("");
let worker: Worker | undefined;
let requestId = 0;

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

onBeforeUnmount(() => {
  worker?.terminate();
  worker = undefined;
});

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement;
  file.value = input.files?.[0] ?? null;
  error.value = "";
  result.value = "";
}

function onDrop(event: DragEvent) {
  const dropped = event.dataTransfer?.files?.[0];
  if (!dropped) return;
  file.value = dropped;
  error.value = "";
  result.value = "";
}

async function run() {
  if (!file.value || busy.value) return;
  const input = file.value;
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
    if (["csv", "json"].includes(extension)) data = await input.text();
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
    if (worker) worker.terminate();
    worker = new Worker(
      new URL("../workers/spreadsheet.worker.ts", import.meta.url),
      { type: "module" },
    );
    const id = ++requestId;
    const response = await new Promise<{
      ok: boolean;
      error?: string;
      files?: { name: string; data: ArrayBuffer; type: string }[];
    }>((resolve, reject) => {
      const active = worker;
      if (!active) return reject(new Error("Worker unavailable"));
      active.onmessage = (event: MessageEvent) => {
        if (event.data?.id === id) resolve(event.data);
      };
      active.onerror = () =>
        reject(
          new Error(
            en.value
              ? "The spreadsheet worker stopped unexpectedly."
              : "表格处理线程意外停止。",
          ),
        );
      active.postMessage(
        { id, action: action.value, name: input.name, data },
        data instanceof ArrayBuffer ? [data] : [],
      );
    });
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
    error.value =
      cause instanceof Error
        ? cause.message
        : en.value
          ? "Processing failed. Try another file."
          : "处理失败，请尝试其他文件。";
  } finally {
    busy.value = false;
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
          ? "CSV export prefixes formula-like values with an apostrophe to reduce spreadsheet formula injection risk. Values are read as displayed text when converting to CSV or JSON."
          : "导出 CSV 时会为类似公式的单元格添加单引号，以降低公式注入风险。转换为 CSV 或 JSON 时读取单元格显示值。"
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
