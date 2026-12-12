<script setup lang="ts">
import type { ToolDefinition } from "../tools/registry";
import { usePreferences } from "../composables/usePreferences";
import IconSymbol from "./IconSymbol.vue";

defineProps<{ tool: ToolDefinition }>();
const { language } = usePreferences();
</script>

<template>
  <RouterLink :to="'/tools/' + tool.id" class="tool-card">
    <span class="tool-icon"><IconSymbol :name="tool.icon" :size="21" /></span>
    <span class="tool-copy"
      ><strong>{{ tool.title[language] }}</strong
      ><span>{{ tool.description[language] }}</span></span
    >
    <IconSymbol class="tool-arrow" name="ArrowUpRight" :size="17" />
  </RouterLink>
</template>
