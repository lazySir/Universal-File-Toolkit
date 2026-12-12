<script setup lang="ts">
import { watch } from "vue";
import AppHeader from "./components/AppHeader.vue";
import AppFooter from "./components/AppFooter.vue";
import { usePreferences } from "./composables/usePreferences";

const { language, theme } = usePreferences();
watch(
  theme,
  (value) => {
    document.documentElement.dataset.theme = value;
  },
  { immediate: true },
);
watch(
  language,
  (value) => {
    document.documentElement.lang = value === "zh" ? "zh-CN" : "en";
  },
  { immediate: true },
);
</script>

<template>
  <div class="app-shell">
    <AppHeader />
    <main id="main-content" class="main-content"><RouterView /></main>
    <AppFooter />
  </div>
</template>
