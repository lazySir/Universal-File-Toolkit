<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { useRoute } from "vue-router";
import { getTool } from "../tools/registry";
import { usePreferences } from "../composables/usePreferences";
import IconSymbol from "../components/IconSymbol.vue";

const route = useRoute();
const { language, isEnglish } = usePreferences();
const tool = computed(() => getTool(String(route.params.tool)));
const ToolComponent = computed(() =>
  tool.value?.component ? defineAsyncComponent(tool.value.component) : null,
);
</script>

<template>
  <div class="page-wrap inner-page tool-page">
    <nav
      class="breadcrumbs"
      :aria-label="isEnglish ? 'Breadcrumb' : '面包屑导航'"
    >
      <RouterLink to="/">{{
        isEnglish ? "Home" : "首页"
      }}</RouterLink><IconSymbol name="ArrowRight" :size="13" /><RouterLink
        :to="'/category/' + tool?.category"
        >{{
          tool?.category === "text"
            ? isEnglish
              ? "Text tools"
              : "文本工具"
            : tool?.category === "image"
              ? isEnglish
                ? "Image tools"
                : "图片工具"
              : tool?.category === "spreadsheet"
                ? isEnglish
                  ? "Spreadsheet tools"
                  : "表格工具"
                : isEnglish
                  ? "PDF tools"
                  : "PDF 工具"
        }}</RouterLink
      ><IconSymbol name="ArrowRight" :size="13" /><span>{{
        tool?.title[language]
      }}</span>
    </nav>
    <header class="tool-page-heading">
      <span class="tool-icon large"
        ><IconSymbol :name="tool?.icon || 'FileText'" :size="24"
      /></span>
      <div>
        <h1>{{ tool?.title[language] }}</h1>
        <p>{{ tool?.description[language] }}</p>
      </div>
    </header>
    <aside class="local-note">
      <IconSymbol name="ShieldCheck" :size="17" /><span>{{
        isEnglish
          ? "This tool runs in your browser. Your files are not uploaded."
          : "此工具在浏览器中运行，文件不会上传。"
      }}</span>
    </aside>
    <section class="tool-workspace">
      <component
        :is="ToolComponent"
        v-if="ToolComponent && tool"
        :tool="tool.id"
        :locale="language"
      />
      <div v-else class="coming-soon-card">
        <span class="coming-icon"><IconSymbol name="Clock3" :size="24" /></span>
        <div>
          <strong>{{
            isEnglish ? "This tool is coming soon" : "这个工具即将推出"
          }}</strong>
          <p>
            {{
              isEnglish
                ? "We will only list it here when it can process files locally and reliably."
                : "只有在可以可靠地本地处理文件后，我们才会开放这个工具。"
            }}
          </p>
        </div>
      </div>
    </section>
  </div>
</template>
