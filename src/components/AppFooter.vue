<script setup lang="ts">
import IconSymbol from "./IconSymbol.vue";
import { usePreferences } from "../composables/usePreferences";
const { isEnglish } = usePreferences();
</script>

<template>
  <footer class="site-footer">
    <div class="footer-inner">
      <div class="footer-brand">
        <span class="brand-mark small"><span>f</span></span
        ><span class="brand-name">file<span>kit</span></span>
      </div>
      <p>
        {{
          isEnglish
            ? "Private by design. Process files right in your browser."
            : "以隐私为先，文件就在你的浏览器中处理。"
        }}
      </p>
      <span class="footer-note"
        ><IconSymbol name="ShieldCheck" :size="15" />
        {{
          isEnglish
            ? "Your files stay on your device"
            : "文件始终留在你的设备上"
        }}</span
      >
      <span class="copyright">© 2026 filekit</span>
    </div>
  </footer>
</template>
