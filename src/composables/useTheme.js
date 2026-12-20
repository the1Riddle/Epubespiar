import { computed, readonly, ref, shallowRef } from "vue";
import {
  themes,
  themeOptions,
  normalizeTheme,
  resolveTheme,
  installed,
  findTheme,
  readThemes,
  themePrefix,
  candidate,
  savePalette,
  deletePalette,
} from "../ui/reader/styles/themes/registry.js";

import { themeCSS } from "../ui/reader/styles/themes/format.js";

const preview = shallowRef(null);
let stylesheet;
const preference = ref("auto");
const resolvedTheme = ref("light");
const isLoading = ref(true);
let initialization;
let mediaQuery;

function readLocalPreference() {
  try {
    const stored = localStorage.getItem("reader-theme");
    if (stored !== null) return normalizeTheme(stored);
    const devStored =
      localStorage.getItem("local_reader-theme") ||
      localStorage.getItem("local_mode");
    if (devStored !== null) return normalizeTheme(JSON.parse(devStored));
    return normalizeTheme(localStorage.getItem("vueuse-color-scheme"));
  } catch {
    return "auto";
  }
}

function applyTheme() {
  const theme =
    preview.value ??
    findTheme(resolveTheme(preference.value, mediaQuery.matches));
  resolvedTheme.value = theme.id;
  if (!stylesheet) {
    stylesheet = document.createElement("style");
    document.head.prepend(stylesheet);
  }
  stylesheet.textContent = themeCSS(theme, findTheme(theme.appearance));
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.appearance = theme.appearance;
}

// Applying a preview or responding to another tab must never write back stale state.
function mirrorPreference() {
  try {
    // Synchronous mirror prevents a flash while extension storage loads next time.
    localStorage.setItem("reader-theme", preference.value);
  } catch {
    /* The theme still works when storage is unavailable. */
  }
}

export function initializeTheme() {
  if (initialization) return initialization;
  mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  readThemes();
  preference.value = readLocalPreference();
  applyTheme();
  mediaQuery.addEventListener("change", () => {
    if (preference.value === "auto") applyTheme();
  });
  window.addEventListener("storage", (event) => {
    if (
      event.key &&
      !event.key.startsWith(themePrefix) &&
      event.key !== "reader-theme"
    )
      return;
    readThemes();
    preference.value = readLocalPreference();
    applyTheme();
  });

  const storage = globalThis.chrome?.storage;
  initialization = new Promise((resolve) => {
    if (!storage?.local) {
      isLoading.value = false;
      resolve();
      return;
    }
    storage.local.get(["reader-theme", "mode"], (result) => {
      const error = globalThis.chrome?.runtime?.lastError;
      if (!error) {
        readThemes();
        // Only migrate legacy mode when a saved reader theme does not exist.
        preference.value = normalizeTheme(
          result?.["reader-theme"] ?? result?.mode ?? preference.value,
        );
        mirrorPreference();
        applyTheme();
      }
      isLoading.value = false;
      resolve();
    });
    storage.onChanged?.addListener((changes, area) => {
      if (area === "local" && changes["reader-theme"]) {
        readThemes();
        preference.value = normalizeTheme(changes["reader-theme"].newValue);
        applyTheme();
      }
    });
  });
  return initialization;
}

function previewTheme(text) {
  preview.value = text === null ? null : candidate(text);
  applyTheme();
}

function setTheme(value) {
  preview.value = null;
  preference.value = normalizeTheme(value);
  applyTheme();
  mirrorPreference();
  const storage = globalThis.chrome?.storage;
  storage?.local?.set({ "reader-theme": preference.value });
}

export function useTheme() {
  initializeTheme();
  const isDark = computed(
    () =>
      (preview.value ?? findTheme(resolvedTheme.value))?.appearance === "dark",
  );
  return {
    themes,
    themeOptions,
    currentTheme: readonly(preference),
    resolvedTheme: readonly(resolvedTheme),
    colorSchema: readonly(preference),
    isDark,
    isLoading: readonly(isLoading),
    setTheme,
    installed: readonly(installed),
    preview: readonly(preview),
    previewTheme,
    installTheme: (text) => setTheme(savePalette(text)),
    removeTheme(id) {
      deletePalette(id);
      if (preference.value === id) setTheme("auto");
    },
    toggleDark: () => setTheme(isDark.value ? "light" : "dark"),
    cycleTheme: () => {
      const index = themes.value.findIndex(
        (theme) => theme.id === resolvedTheme.value,
      );
      setTheme(themes.value[(index + 1) % themes.value.length].id);
    },
  };
}
