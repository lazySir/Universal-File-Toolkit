<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import IconSymbol from "./IconSymbol.vue";
import { usePreferences } from "../composables/usePreferences";

const router = useRouter();
const query = ref("");
const menuOpen = ref(false);
const { language, isEnglish, theme, toggleLanguage, toggleTheme } =
  usePreferences();
function search() {
  const value = query.value.trim();
  router.push(value ? { path: "/", query: { q: value } } : "/");
  menuOpen.value = false;
}
</script>

<template>
  <header class="site-header">
    <div class="header-inner">
      <RouterLink to="/" class="brand" aria-label="Universal File Toolkit home">
        <span class="brand-mark"
          ><IconSymbol name="Sparkles" :size="21"
        /></span>
        <span class="brand-name">file<span>kit</span></span>
      </RouterLink>
      <nav
        class="desktop-nav"
        :aria-label="isEnglish ? 'Main navigation' : '主导航'"
      >
        <RouterLink to="/category/pdf">PDF</RouterLink>
        <RouterLink to="/category/image">{{
          isEnglish ? "Images" : "图片"
        }}</RouterLink>
        <RouterLink to="/category/spreadsheet">{{
          isEnglish ? "Spreadsheets" : "表格"
        }}</RouterLink>
        <RouterLink to="/category/text">{{
          isEnglish ? "Text tools" : "文本工具"
        }}</RouterLink>
      </nav>
      <form class="header-search" role="search" @submit.prevent="search">
        <IconSymbol name="Search" :size="17" />
        <input
          v-model="query"
          :aria-label="isEnglish ? 'Search tools' : '搜索工具'"
          :placeholder="isEnglish ? 'Search tools…' : '搜索工具…'"
        />
        <kbd>/</kbd>
      </form>
      <div class="header-actions">
        <button
          class="icon-button language-button"
          type="button"
          :aria-label="isEnglish ? '切换到中文' : 'Switch to English'"
          @click="toggleLanguage"
        >
          <IconSymbol name="Globe2" :size="17" /><span>{{
            language === "zh" ? "EN" : "中"
          }}</span>
        </button>
        <button
          class="icon-button theme-button"
          type="button"
          :aria-label="
            theme === 'dark'
              ? isEnglish
                ? 'Switch to light theme'
                : '切换浅色主题'
              : isEnglish
                ? 'Switch to dark theme'
                : '切换深色主题'
          "
          @click="toggleTheme"
        >
          <IconSymbol :name="theme === 'dark' ? 'Sun' : 'Moon'" :size="18" />
        </button>
        <button
          class="icon-button mobile-menu-button"
          type="button"
          :aria-expanded="menuOpen"
          :aria-label="isEnglish ? 'Open navigation' : '打开导航'"
          @click="menuOpen = !menuOpen"
        >
          <IconSymbol :name="menuOpen ? 'X' : 'Menu'" :size="20" />
        </button>
      </div>
    </div>
    <div v-if="menuOpen" class="mobile-nav">
      <RouterLink to="/category/pdf" @click="menuOpen = false">PDF</RouterLink>
      <RouterLink to="/category/image" @click="menuOpen = false">{{
        isEnglish ? "Image tools" : "图片工具"
      }}</RouterLink>
      <RouterLink to="/category/spreadsheet" @click="menuOpen = false">{{
        isEnglish ? "Spreadsheet tools" : "表格工具"
      }}</RouterLink>
      <RouterLink to="/category/text" @click="menuOpen = false">{{
        isEnglish ? "Text tools" : "文本工具"
      }}</RouterLink>
    </div>
  </header>
</template>
