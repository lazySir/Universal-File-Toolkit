import { computed, ref, watch } from "vue";

const readStored = (key: string, fallback: string) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const language = ref<"zh" | "en">(
  readStored("uft-language", "zh") === "en" ? "en" : "zh",
);
const theme = ref<"light" | "dark">(
  readStored("uft-theme", "light") === "dark" ? "dark" : "light",
);
watch(language, (value) => {
  try {
    localStorage.setItem("uft-language", value);
  } catch {
    /* storage can be disabled */
  }
});
watch(theme, (value) => {
  try {
    localStorage.setItem("uft-theme", value);
  } catch {
    /* storage can be disabled */
  }
});

export function usePreferences() {
  const isEnglish = computed(() => language.value === "en");
  function toggleLanguage() {
    language.value = language.value === "zh" ? "en" : "zh";
  }
  function toggleTheme() {
    theme.value = theme.value === "light" ? "dark" : "light";
  }
  return { language, theme, isEnglish, toggleLanguage, toggleTheme };
}
