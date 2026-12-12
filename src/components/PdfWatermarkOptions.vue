<script setup lang="ts">
import { computed } from "vue";
import type { PdfWatermarkSettings } from "../lib/pdf-types";

const props = defineProps<{
  modelValue: PdfWatermarkSettings;
  errors: {
    text: string;
    fontSize: string;
    color: string;
    opacity: string;
    angle: string;
  };
  disabled: boolean;
  english: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: PdfWatermarkSettings];
}>();
const labels = computed(() =>
  props.english
    ? {
        title: "Text watermark",
        text: "Watermark text",
        placeholder: "For example: Internal draft",
        size: "Font size (pt)",
        color: "Text color",
        opacity: "Opacity",
        angle: "Angle (°)",
        placement: "Placement",
        center: "Centered",
        tile: "Repeat across page",
        hint: "Supports Chinese and English using fonts on this device. Original text and images remain selectable.",
      }
    : {
        title: "文字水印",
        text: "水印文字",
        placeholder: "例如：内部资料",
        size: "字号（磅）",
        color: "文字颜色",
        opacity: "不透明度",
        angle: "角度（°）",
        placement: "排列方式",
        center: "页面居中",
        tile: "平铺重复",
        hint: "支持中英文，使用本机字体。原有文字与图片保持可选取。",
      },
);

function update<Key extends keyof PdfWatermarkSettings>(
  key: Key,
  value: PdfWatermarkSettings[Key],
) {
  emit("update:modelValue", { ...props.modelValue, [key]: value });
}

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value;
}

function updateNumber(key: "fontSize" | "angle", event: Event) {
  const value = inputValue(event);
  const number = Number(value);
  update(key, value.trim() && Number.isFinite(number) ? number : NaN);
}
</script>

<template>
  <fieldset
    class="watermark-options"
    :disabled="disabled"
    :aria-label="labels.title"
    aria-describedby="pdf-watermark-hint"
  >
    <div class="watermark-field watermark-text">
      <label for="pdf-watermark-text">{{ labels.text }}</label>
      <input
        id="pdf-watermark-text"
        type="text"
        :value="modelValue.text"
        :placeholder="labels.placeholder"
        maxlength="240"
        autocomplete="off"
        :aria-invalid="errors.text ? 'true' : undefined"
        :aria-describedby="errors.text ? 'pdf-watermark-text-error' : undefined"
        @input="update('text', inputValue($event))"
      />
      <p
        v-if="errors.text"
        id="pdf-watermark-text-error"
        class="watermark-error"
      >
        {{ errors.text }}
      </p>
    </div>
    <div class="watermark-field">
      <label for="pdf-watermark-size">{{ labels.size }}</label>
      <input
        id="pdf-watermark-size"
        type="number"
        :value="Number.isFinite(modelValue.fontSize) ? modelValue.fontSize : ''"
        min="12"
        max="96"
        step="1"
        :aria-invalid="errors.fontSize ? 'true' : undefined"
        :aria-describedby="
          errors.fontSize ? 'pdf-watermark-size-error' : undefined
        "
        @input="updateNumber('fontSize', $event)"
      />
      <p
        v-if="errors.fontSize"
        id="pdf-watermark-size-error"
        class="watermark-error"
      >
        {{ errors.fontSize }}
      </p>
    </div>
    <div class="watermark-field">
      <label for="pdf-watermark-color">{{ labels.color }}</label>
      <input
        id="pdf-watermark-color"
        type="color"
        :value="modelValue.color"
        :aria-invalid="errors.color ? 'true' : undefined"
        :aria-describedby="
          errors.color ? 'pdf-watermark-color-error' : undefined
        "
        @input="update('color', inputValue($event))"
      />
      <p
        v-if="errors.color"
        id="pdf-watermark-color-error"
        class="watermark-error"
      >
        {{ errors.color }}
      </p>
    </div>
    <div class="watermark-field">
      <label for="pdf-watermark-opacity"
        >{{ labels.opacity }}
        <output for="pdf-watermark-opacity"
          >{{ Math.round(modelValue.opacity * 100) }}%</output
        ></label
      >
      <input
        id="pdf-watermark-opacity"
        type="range"
        :value="Math.round(modelValue.opacity * 100)"
        min="5"
        max="100"
        step="1"
        :aria-invalid="errors.opacity ? 'true' : undefined"
        :aria-describedby="
          errors.opacity ? 'pdf-watermark-opacity-error' : undefined
        "
        @input="update('opacity', Number(inputValue($event)) / 100)"
      />
      <p
        v-if="errors.opacity"
        id="pdf-watermark-opacity-error"
        class="watermark-error"
      >
        {{ errors.opacity }}
      </p>
    </div>
    <div class="watermark-field">
      <label for="pdf-watermark-angle">{{ labels.angle }}</label>
      <input
        id="pdf-watermark-angle"
        type="number"
        :value="Number.isFinite(modelValue.angle) ? modelValue.angle : ''"
        min="-90"
        max="90"
        step="1"
        :aria-invalid="errors.angle ? 'true' : undefined"
        :aria-describedby="
          errors.angle ? 'pdf-watermark-angle-error' : undefined
        "
        @input="updateNumber('angle', $event)"
      />
      <p
        v-if="errors.angle"
        id="pdf-watermark-angle-error"
        class="watermark-error"
      >
        {{ errors.angle }}
      </p>
    </div>
    <div class="watermark-field watermark-text">
      <label for="pdf-watermark-placement">{{ labels.placement }}</label>
      <select
        id="pdf-watermark-placement"
        :value="modelValue.placement"
        @change="
          update('placement', inputValue($event) === 'tile' ? 'tile' : 'center')
        "
      >
        <option value="center">{{ labels.center }}</option>
        <option value="tile">{{ labels.tile }}</option>
      </select>
    </div>
    <p id="pdf-watermark-hint" class="watermark-hint">{{ labels.hint }}</p>
  </fieldset>
</template>

<style scoped>
.watermark-options {
  display: grid;
  color-scheme: light;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 13px 12px;
  min-width: 0;
  margin: 18px 0 0;
  padding: 0;
  border: 0;
}
.watermark-field {
  min-width: 0;
}
.watermark-text,
.watermark-hint {
  grid-column: 1 / -1;
}
.watermark-error {
  margin: 5px 0 0;
  color: #b43e3e;
  font-size: 11px;
  line-height: 1.4;
}
.watermark-field label {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 7px;
  color: var(--pdf-ink, var(--text));
  font-size: 12px;
  font-weight: 750;
}
.watermark-field output {
  color: var(--pdf-muted, var(--muted));
  font-weight: 500;
}
.watermark-field input,
.watermark-field select {
  width: 100%;
  min-width: 0;
  min-height: 39px;
  padding: 9px 11px;
  color: var(--pdf-ink, var(--text));
  background: #fff;
  border: 1px solid var(--pdf-border, var(--line-strong));
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
}
.watermark-field input:focus-visible,
.watermark-field select:focus-visible {
  outline: 2px solid var(--pdf-accent, var(--brand));
  outline-offset: 2px;
}
.watermark-field input[type="color"] {
  padding: 5px;
  cursor: pointer;
}
.watermark-field input[type="range"] {
  display: block;
  padding: 0;
  border: 0;
  accent-color: var(--pdf-accent, var(--brand));
}
.watermark-options:disabled {
  opacity: 0.65;
}
.watermark-options:disabled input,
.watermark-options:disabled select {
  cursor: not-allowed;
}
.watermark-hint {
  margin: 0;
  color: var(--pdf-muted, var(--muted));
  font-size: 11px;
  line-height: 1.5;
}
@media (max-width: 380px) {
  .watermark-options {
    gap: 12px 9px;
  }
}
</style>
