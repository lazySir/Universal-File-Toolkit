<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import { categories, tools } from "../tools/registry";
import { usePreferences } from "../composables/usePreferences";
import ToolCard from "../components/ToolCard.vue";
import IconSymbol from "../components/IconSymbol.vue";

const route = useRoute();
const { language, isEnglish } = usePreferences();
const category = computed(() =>
  categories.find((item) => item.id === route.params.category),
);
const categoryTools = computed(() =>
  tools.filter((tool) => tool.category === route.params.category),
);
</script>

<template>
  <div class="page-wrap inner-page">
    <nav
      class="breadcrumbs"
      :aria-label="isEnglish ? 'Breadcrumb' : '面包屑导航'"
    >
      <RouterLink to="/">{{
        isEnglish ? "Home" : "首页"
      }}</RouterLink><IconSymbol name="ArrowRight" :size="13" /><span>{{
        category?.title[language]
      }}</span>
    </nav>
    <section v-if="category" class="category-hero">
      <span class="category-icon large"
        ><IconSymbol :name="category.icon" :size="26"
      /></span>
      <div>
        <span class="section-kicker">{{
          isEnglish ? "TOOL COLLECTION" : "工具分类"
        }}</span>
        <h1>{{ category.title[language] }}</h1>
        <p>{{ category.description[language] }}</p>
      </div>
    </section>
    <section v-if="categoryTools.length" class="category-tools">
      <div class="section-heading">
        <div>
          <h2>{{ isEnglish ? "Available tools" : "可用工具" }}</h2>
        </div>
        <span class="section-subtitle"
          >{{ categoryTools.length }}
          {{
            isEnglish ? "tools, processed locally" : "个工具，全部本地处理"
          }}</span
        >
      </div>
      <div class="tool-grid">
        <ToolCard v-for="tool in categoryTools" :key="tool.id" :tool="tool" />
      </div>
    </section>
    <section v-else-if="category" class="coming-soon-card">
      <span class="coming-icon"><IconSymbol name="Clock3" :size="24" /></span>
      <div>
        <strong>{{
          isEnglish
            ? "Tools in this collection are being prepared"
            : "这个分类的工具正在准备中"
        }}</strong>
        <p>
          {{
            isEnglish
              ? "We are building reliable browser-based tools for this category. Check back soon."
              : "我们正在为这个分类构建可靠的浏览器本地工具，敬请期待。"
          }}
        </p>
      </div>
    </section>
    <section v-else class="empty-state">
      <strong>{{
        isEnglish ? "Category not found" : "没有找到这个分类"
      }}</strong><RouterLink class="text-link" to="/">{{
        isEnglish ? "Back home" : "返回首页"
      }}</RouterLink>
    </section>
  </div>
</template>
