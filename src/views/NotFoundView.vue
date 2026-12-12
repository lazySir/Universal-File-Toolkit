<script setup lang="ts">
import { usePreferences } from "../composables/usePreferences";
import IconSymbol from "../components/IconSymbol.vue";
const { isEnglish } = usePreferences();
</script>

<template>
  <section class="page-wrap not-found-page">
    <span class="not-found-icon"
      ><IconSymbol name="CircleHelp" :size="28" /></span
    ><span class="section-kicker">404</span>
    <h1>{{ isEnglish ? "Page not found" : "页面不存在" }}</h1>
    <p>
      {{
        isEnglish
          ? "The link may be outdated or the page may have moved."
          : "链接可能已过期，或者页面已移动。"
      }}
    </p>
    <RouterLink class="button-primary" to="/">{{
      isEnglish ? "Go to homepage" : "返回首页"
    }}</RouterLink>
  </section>
</template>
