<script setup lang="ts">
import { computed, ref } from "vue";
import { downloadBlob, sanitizeFileName } from "../lib/files";
import {
  decodeBase64,
  decodeUrl,
  deduplicateLines,
  diffLines,
  encodeBase64,
  encodeUrl,
  formatJson,
  type DiffLine,
} from "../lib/text";

const props = withDefaults(defineProps<{ tool: string; locale?: string }>(), {
  locale: "en",
});
const isZh = computed(() => props.locale.toLowerCase().startsWith("zh"));
const isDiff = computed(() => props.tool === "text-diff");
const isDedupe = computed(() => props.tool === "text-dedupe");
const isBase64 = computed(() => props.tool === "base64");
const isUrl = computed(() => props.tool === "url-codec");
const isJson = computed(
  () => props.tool === "json-format" || props.tool === "json-minify",
);
const title = computed(() => {
  const en: Record<string, string> = {
    "json-format": "Format JSON",
    "json-minify": "Minify JSON",
    base64: "Base64 encoder / decoder",
    "url-codec": "URL encoder / decoder",
    "text-diff": "Compare text",
    "text-dedupe": "Remove duplicate lines",
  };
  const zh: Record<string, string> = {
    "json-format": "JSON 格式化",
    "json-minify": "JSON 压缩",
    base64: "Base64 编码 / 解码",
    "url-codec": "URL 编码 / 解码",
    "text-diff": "文本比较",
    "text-dedupe": "文本去重",
  };
  return (isZh.value ? zh : en)[props.tool] ?? "Text tool";
});
const inputLabel = computed(() => (isZh.value ? "输入" : "Input"));
const outputLabel = computed(() => (isZh.value ? "输出" : "Output"));
const runLabel = computed(() => (isZh.value ? "处理文本" : "Process text"));
const errorLabel = computed(() =>
  isZh.value ? "无法处理" : "Could not process",
);
const localLabel = computed(() =>
  isZh.value
    ? "文本仅在此浏览器中处理，不会上传。"
    : "Text is processed in this browser and never uploaded.",
);
const textA = ref("");
const textB = ref("");
const output = ref("");
const error = ref("");
const mode = ref<"encode" | "decode">("encode");
const urlMode = ref<"component" | "uri">("component");
const trimDuplicates = ref(false);
const diff = ref<DiffLine[]>([]);
const hasRun = ref(false);
const resultStatus = ref("");
const diffOutput = computed(() =>
  diff.value
    .map(
      (line) =>
        (line.type === "added" ? "+" : line.type === "removed" ? "-" : " ") +
        line.text,
    )
    .join("\n"),
);

function run(): void {
  error.value = "";
  resultStatus.value = "";
  output.value = "";
  diff.value = [];
  hasRun.value = true;
  try {
    if (isJson.value)
      output.value = formatJson(textA.value, props.tool === "json-minify");
    else if (isBase64.value)
      output.value =
        mode.value === "encode"
          ? encodeBase64(textA.value)
          : decodeBase64(textA.value);
    else if (isUrl.value)
      output.value =
        mode.value === "encode"
          ? encodeUrl(textA.value, urlMode.value)
          : decodeUrl(textA.value, urlMode.value);
    else if (isDedupe.value)
      output.value = deduplicateLines(textA.value, trimDuplicates.value);
    else if (isDiff.value) diff.value = diffLines(textA.value, textB.value);
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : "Invalid input.";
    hasRun.value = false;
  }
}

function saveOutput(): void {
  if (!hasRun.value) return;
  const content = isDiff.value ? diffOutput.value : output.value;
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const base = isDiff.value
    ? isZh.value
      ? "文本比较"
      : "text-diff"
    : isZh.value
      ? "处理结果"
      : "text-result";
  downloadBlob(blob, sanitizeFileName(base + ".txt"));
  resultStatus.value = isZh.value ? "结果已下载。" : "Result downloaded.";
}

async function copyOutput(): Promise<void> {
  if (!hasRun.value) return;
  try {
    if (!navigator.clipboard) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(
      isDiff.value ? diffOutput.value : output.value,
    );
    error.value = "";
    resultStatus.value = isZh.value
      ? isDiff.value
        ? "差异已复制到剪贴板。"
        : "结果已复制到剪贴板。"
      : isDiff.value
        ? "Diff copied to clipboard."
        : "Result copied to clipboard.";
  } catch {
    resultStatus.value = "";
    error.value = isZh.value
      ? "无法访问剪贴板，请手动选择并复制输出。"
      : "Clipboard access is unavailable. Select and copy the output manually.";
  }
}
</script>

<template>
  <section class="text-tool" :aria-label="title">
    <div class="text-privacy">
      <span aria-hidden="true">●</span> {{ localLabel }}
    </div>
    <p class="text-limits">
      {{
        isZh
          ? "每段输入最多 100 万个字符；文本比较最多 5,000 行。"
          : "Up to 1 million characters per input; text comparison supports up to 5,000 lines."
      }}
    </p>
    <div v-if="isBase64 || isUrl" class="text-toolbar">
      <div
        class="text-segment"
        role="group"
        :aria-label="isZh ? '转换方向' : 'Conversion direction'"
      >
        <button
          type="button"
          :aria-pressed="mode === 'encode'"
          @click="mode = 'encode'"
        >
          {{ isZh ? "编码" : "Encode" }}
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'decode'"
          @click="mode = 'decode'"
        >
          {{ isZh ? "解码" : "Decode" }}
        </button>
      </div>
      <label v-if="isUrl" class="text-mode-select"
        ><span>{{ isZh ? "模式" : "Mode" }}</span
        ><select v-model="urlMode">
          <option value="component">{{ isZh ? "组件" : "Component" }}</option>
          <option value="uri">URI</option>
        </select></label
      >
    </div>
    <div v-if="isDiff" class="text-input-grid">
      <label
        ><span>{{ isZh ? "原文" : "Original text" }}</span
        ><textarea
          v-model="textA"
          spellcheck="false"
          :placeholder="
            isZh ? '在此粘贴第一段文本…' : 'Paste the first text here…'
          "
        ></textarea>
      </label>
      <label
        ><span>{{ isZh ? "修改后" : "Modified text" }}</span
        ><textarea
          v-model="textB"
          spellcheck="false"
          :placeholder="
            isZh ? '在此粘贴第二段文本…' : 'Paste the second text here…'
          "
        ></textarea>
      </label>
    </div>
    <div v-else class="text-input-grid">
      <label
        ><span>{{ inputLabel }}</span
        ><textarea
          v-model="textA"
          spellcheck="false"
          :placeholder="
            isZh ? '在此输入或粘贴文本…' : 'Type or paste text here…'
          "
        ></textarea>
      </label>
      <label v-if="hasRun" class="text-output-field"
        ><span>{{ outputLabel }}</span
        ><textarea :value="output" readonly spellcheck="false"></textarea>
      </label>
    </div>
    <label v-if="isDedupe" class="text-checkbox"
      ><input v-model="trimDuplicates" type="checkbox" /><span>{{
        isZh
          ? "比较前忽略行首和行尾空格"
          : "Ignore leading and trailing spaces when comparing lines"
      }}</span></label
    >
    <p v-if="error" class="text-error" role="alert">
      {{ errorLabel }}: {{ error }}
    </p>
    <div class="text-actions">
      <button class="text-primary" type="button" @click="run">
        {{ runLabel }}
      </button>
      <button
        v-if="hasRun"
        class="text-secondary"
        type="button"
        @click="copyOutput"
      >
        {{
          isDiff ? (isZh ? "复制差异" : "Copy diff") : isZh ? "复制" : "Copy"
        }}
      </button>
      <button
        v-if="hasRun"
        class="text-secondary"
        type="button"
        @click="saveOutput"
      >
        {{
          isDiff
            ? isZh
              ? "下载差异 TXT"
              : "Download diff TXT"
            : isZh
              ? "下载 TXT"
              : "Download TXT"
        }}
      </button>
    </div>
    <p v-if="resultStatus" class="text-status" role="status" aria-live="polite">
      {{ resultStatus }}
    </p>
    <div
      v-if="isDiff && diff.length"
      class="text-diff-result"
      aria-live="polite"
    >
      <div class="text-diff-heading">
        <strong>{{ outputLabel }}</strong><span
          >{{ diff.filter((line) => line.type === "added").length }} + /
          {{ diff.filter((line) => line.type === "removed").length }} −</span
        >
      </div>
      <ol>
        <li
          v-for="(line, index) in diff"
          :key="index"
          :class="'diff-' + line.type"
        >
          <span class="diff-mark">{{
            line.type === "added" ? "+" : line.type === "removed" ? "−" : " "
          }}</span><code>{{ line.text || " " }}</code>
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.text-tool {
  display: grid;
  gap: 16px;
  color: var(--text-primary, #182b27);
}
.text-privacy {
  color: #61756c;
  font-size: 13px;
}
.text-privacy span {
  color: #248760;
  font-size: 9px;
  vertical-align: 2px;
}
.text-limits {
  margin: 0;
  color: #71817b;
  font-size: 12px;
}
.text-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.text-segment {
  display: inline-flex;
  padding: 4px;
  gap: 2px;
  border-radius: 11px;
  background: #f0f5f2;
}
.text-segment button {
  padding: 8px 14px;
  border: 0;
  border-radius: 8px;
  color: #587067;
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.text-segment button[aria-pressed="true"] {
  background: white;
  color: #17664e;
  box-shadow: 0 1px 4px #183d2f18;
  font-weight: 700;
}
.text-mode-select {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #667871;
}
.text-mode-select select {
  min-height: 38px;
  padding: 0 10px;
  border: 1px solid #dce6e1;
  border-radius: 9px;
  background: white;
  color: inherit;
}
.text-input-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: 14px;
}
.text-input-grid > label {
  display: grid;
  gap: 8px;
  min-width: 0;
  font-size: 13px;
  font-weight: 700;
}
.text-input-grid textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 260px;
  resize: vertical;
  border: 1px solid #dce6e1;
  border-radius: 13px;
  padding: 13px;
  color: #20332d;
  background: #fff;
  font:
    13px/1.55 ui-monospace,
    SFMono-Regular,
    Menlo,
    Consolas,
    monospace;
}
.text-input-grid textarea:focus {
  outline: 3px solid #d9eee4;
  border-color: #65a98b;
}
.text-output-field textarea {
  background: #f9fbfa;
}
.text-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #60736b;
  font-size: 13px;
}
.text-checkbox input {
  accent-color: #187456;
}
.text-error {
  margin: 0;
  color: #aa342e;
  font-size: 14px;
}
.text-status {
  margin: -8px 0 0;
  color: #17664e;
  font-size: 13px;
}
.text-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
}
.text-primary,
.text-secondary {
  min-height: 42px;
  padding: 0 16px;
  border-radius: 10px;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.text-primary {
  border: 0;
  color: white;
  background: #17664e;
}
.text-secondary {
  border: 1px solid #d7e4dd;
  color: #245a49;
  background: white;
}
.text-diff-result {
  border: 1px solid #e0e9e5;
  border-radius: 13px;
  overflow: hidden;
}
.text-diff-heading {
  padding: 12px 14px;
  display: flex;
  justify-content: space-between;
  border-bottom: 1px solid #e7eeea;
  color: #60736b;
  font-size: 13px;
}
.text-diff-heading strong {
  color: #213b31;
}
.text-diff-result ol {
  list-style: none;
  padding: 0;
  margin: 0;
  overflow: auto;
  max-height: 420px;
}
.text-diff-result li {
  display: flex;
  min-width: max-content;
  padding: 2px 12px;
  font:
    12px/1.65 ui-monospace,
    SFMono-Regular,
    Menlo,
    Consolas,
    monospace;
  white-space: pre;
}
.diff-mark {
  width: 20px;
  flex: none;
  text-align: center;
  color: #73847d;
}
.text-diff-result code {
  font: inherit;
}
.diff-added {
  background: #eaf7ef;
  color: #12613b;
}
.diff-added .diff-mark {
  color: #168047;
}
.diff-removed {
  background: #fff0ee;
  color: #922d27;
}
.diff-removed .diff-mark {
  color: #b63d35;
}
@media (max-width: 560px) {
  .text-input-grid textarea {
    min-height: 210px;
  }
}
</style>
