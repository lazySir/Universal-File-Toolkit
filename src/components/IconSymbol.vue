<script setup lang="ts">
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Binary,
  Braces,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Crop,
  FileImage,
  FileText,
  Github,
  Globe2,
  Image,
  Info,
  Languages,
  Link2,
  ListRestart,
  LockKeyhole,
  Menu,
  Minimize,
  Minimize2,
  Moon,
  RotateCw,
  Scaling,
  Search,
  ShieldCheck,
  Sparkles,
  Stamp,
  Sun,
  Table2,
  Upload,
  X,
  Zap,
} from "lucide-vue-next";
import type { Component } from "vue";

const props = defineProps<{
  name: string;
  size?: number;
  strokeWidth?: number;
}>();
const icons: Record<string, Component> = {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Binary,
  Braces,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Crop,
  FileImage,
  FileText,
  Github,
  Globe2,
  Image,
  Info,
  Languages,
  Link2,
  ListRestart,
  LockKeyhole,
  Menu,
  Minimize,
  Minimize2,
  Moon,
  RotateCw,
  Scaling,
  Search,
  ShieldCheck,
  Sparkles,
  Stamp,
  Sun,
  Table2,
  Upload,
  X,
  Zap,
};
</script>

<template>
  <component
    :is="icons[props.name] || FileText"
    :size="props.size ?? 20"
    :stroke-width="props.strokeWidth ?? 1.8"
    aria-hidden="true"
  />
</template>
