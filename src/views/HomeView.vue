<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import { tools, categories } from "../tools/registry";
import { usePreferences } from "../composables/usePreferences";
import ToolCard from "../components/ToolCard.vue";
import IconSymbol from "../components/IconSymbol.vue";

const route = useRoute();
const { language, isEnglish } = usePreferences();
const searchTerm = computed(() =>
  String(route.query.q ?? "")
    .trim()
    .toLowerCase(),
);
const availableTools = computed(() =>
  !searchTerm.value
    ? tools
    : tools.filter((tool) =>
        (
          tool.title.zh +
          " " +
          tool.title.en +
          " " +
          tool.description.zh +
          " " +
          tool.description.en +
          " " +
          tool.id
        )
          .toLowerCase()
          .includes(searchTerm.value),
      ),
);
const featuredTools = computed(() => availableTools.value.slice(0, 6));
</script>

<template>
  <div class="home-page page-wrap">
    <section class="hero-section">
      <div class="hero-content">
        <div class="eyebrow">
          <span class="eyebrow-dot"></span
          >{{
            isEnglish
              ? "A calmer way to work with files"
              : "更轻松地处理你的文件"
          }}
        </div>
        <h1 v-if="!searchTerm">
          {{
            isEnglish
              ? "Your files,\nright where they belong."
              : "文件处理，\n就在浏览器里。"
          }}
        </h1>
        <h1 v-else>
          {{ isEnglish ? "Tools for" : "搜索结果：" }}
          <span class="accent-text">{{ route.query.q }}</span>
        </h1>
        <p class="hero-description">
          {{
            isEnglish
              ? "A thoughtful toolkit for everyday file tasks. Fast, simple, and private by design."
              : "为日常文件任务打造的实用工具。快速、简单，并且从设计之初就注重隐私。"
          }}
        </p>
        <div class="hero-trust-row">
          <span
            ><IconSymbol name="ShieldCheck" :size="17" />{{
              isEnglish ? "Files stay on your device" : "文件留在你的设备上"
            }}</span
          ><span
            ><IconSymbol name="Zap" :size="17" />{{
              isEnglish ? "No account needed" : "无需注册账号"
            }}</span
          >
        </div>
        <form class="hero-search" role="search" @submit.prevent>
          <IconSymbol name="Search" :size="20" />
          <input
            :value="route.query.q"
            :placeholder="
              isEnglish ? 'What would you like to do?' : '你想要处理什么文件？'
            "
            @input="
              $router.replace({
                path: '/',
                query: {
                  q: ($event.target as HTMLInputElement).value || undefined,
                },
              })
            "
          />
          <button
            type="submit"
            :aria-label="isEnglish ? 'Search tools' : '搜索工具'"
          >
            <IconSymbol name="ArrowRight" :size="19" />
          </button>
        </form>
        <div class="popular-line">
          <span>{{ isEnglish ? "Popular:" : "热门：" }}</span><RouterLink
            to="/tools/pdf-to-word"
            >{{ isEnglish ? "PDF to Word" : "PDF 转 Word" }}</RouterLink
          ><RouterLink to="/tools/image-compress">{{
            isEnglish ? "Compress image" : "图片压缩"
          }}</RouterLink
          ><RouterLink to="/tools/json-format">JSON</RouterLink
          ><RouterLink to="/tools/base64">Base64</RouterLink>
        </div>
      </div>
      <div class="hero-visual" aria-hidden="true">
        <div class="orbit orbit-one"></div>
        <div class="orbit orbit-two"></div>
        <div class="file-tile tile-main">
          <span class="tile-main-icon"
            ><IconSymbol name="FileImage" :size="36" /></span
          ><span class="tile-label">{{
            isEnglish ? "Working locally" : "本地处理中"
          }}</span
          ><span class="tile-status"
            ><i></i>{{ isEnglish ? "Private & secure" : "隐私安全" }}</span
          >
        </div>
        <div class="file-tile tile-side tile-pdf">
          <IconSymbol name="FileText" :size="21" /><b>PDF</b>
        </div>
        <div class="file-tile tile-side tile-image">
          <IconSymbol name="Image" :size="21" /><b>IMG</b>
        </div>
        <div class="sparkle sparkle-a">
          <IconSymbol name="Sparkles" :size="19" />
        </div>
        <div class="sparkle sparkle-b">
          <IconSymbol name="Check" :size="17" />
        </div>
        <div class="visual-caption">
          {{
            isEnglish ? "Your browser does the work." : "由你的浏览器完成处理。"
          }}
        </div>
      </div>
    </section>

    <section class="category-section">
      <div class="section-heading">
        <div>
          <span class="section-kicker">{{
            isEnglish ? "EXPLORE" : "探索工具"
          }}</span>
          <h2>{{ isEnglish ? "Find the right tool" : "找到你需要的工具" }}</h2>
        </div>
        <span class="section-subtitle">{{
          isEnglish
            ? "Simple utilities for your daily workflow."
            : "让日常文件任务更简单。"
        }}</span>
      </div>
      <div class="category-grid">
        <RouterLink
          v-for="category in categories"
          :key="category.id"
          :to="'/category/' + category.id"
          class="category-card"
          :class="'category-' + category.id"
        >
          <span class="category-icon"
            ><IconSymbol :name="category.icon" :size="22" /></span
          ><span class="category-info"
            ><strong>{{ category.title[language] }}</strong
            ><span>{{ category.description[language] }}</span></span
          >
          <span class="category-count"
            >{{ tools.filter((tool) => tool.category === category.id).length }}
            {{ isEnglish ? "tools" : "个工具" }}</span
          ><IconSymbol class="category-arrow" name="ArrowUpRight" :size="17" />
        </RouterLink>
      </div>
    </section>

    <section class="tools-section">
      <div class="section-heading">
        <div>
          <span class="section-kicker">{{
            searchTerm
              ? isEnglish
                ? "SEARCH RESULTS"
                : "搜索结果"
              : isEnglish
                ? "QUICK ACCESS"
                : "快速开始"
          }}</span>
          <h2>
            {{
              searchTerm
                ? isEnglish
                  ? "Matching tools"
                  : "匹配的工具"
                : isEnglish
                  ? "Start with a favorite"
                  : "从常用工具开始"
            }}
          </h2>
        </div>
        <RouterLink v-if="!searchTerm" to="/category/image" class="text-link"
          >{{ isEnglish ? "Browse tools" : "浏览全部工具" }}
          <IconSymbol name="ArrowRight" :size="16"
        /></RouterLink>
      </div>
      <div v-if="featuredTools.length" class="tool-grid">
        <ToolCard v-for="tool in featuredTools" :key="tool.id" :tool="tool" />
      </div>
      <div v-else class="empty-state">
        <span class="empty-icon"><IconSymbol name="Search" :size="23" /></span
        ><strong>{{
          isEnglish ? "No matching tools found" : "没有找到匹配的工具"
        }}</strong
        ><span>{{
          isEnglish
            ? "Try another keyword or browse a category."
            : "试试其他关键词，或浏览上方的分类。"
        }}</span>
      </div>
    </section>

    <section class="privacy-strip">
      <div class="privacy-icon">
        <IconSymbol name="LockKeyhole" :size="22" />
      </div>
      <div>
        <strong>{{
          isEnglish
            ? "Your files never leave your browser."
            : "你的文件不会离开浏览器。"
        }}</strong><span>{{
          isEnglish
            ? "Processing happens locally on your device. We never see or store your files."
            : "所有处理都在你的设备本地完成。我们不会查看或保存你的文件。"
        }}</span>
      </div>
      <IconSymbol class="privacy-check" name="Check" :size="20" />
    </section>
  </div>
</template>
