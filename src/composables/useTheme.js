import { computed, readonly, ref, shallowRef } from "vue";
import {
  themes,
  themeOptions,
  resolveTheme,
  installed,
  findTheme,
  catalog,
} from "../ui/reader/styles/themes/registry.js";
import { candidate, themeStore } from "../ui/reader/styles/themes/storage.js";

import { themeCSS } from "../ui/reader/styles/themes/format.js";

const preview = shallowRef(null);
let stylesheet;
const preference = ref("auto");
const resolvedTheme = ref("light");
const isLoading = ref(true);
let initialization;
let mediaQuery;

const storageError = ref("");
let store;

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

function commit(state) {
  installed.value = state.installed;
  preference.value = state.id;
  applyTheme();
}

async function refresh() {
  try {
    await store.transaction(null, commit);
  } catch {
    storageError.value =
      "Could not sync themes. Check browser storage and reopen the reader.";
  }
}

export function initializeTheme() {
  if (initialization) return initialization;
  let local;
  try {
    local = window.localStorage;
  } catch {
    /* Restricted context. */
  }
  const storage = globalThis.browser?.storage ?? globalThis.chrome?.storage;
  store = themeStore(catalog, storage, local, navigator.locks);
  mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  commit(store.cached());
  mediaQuery.addEventListener("change", () => {
    if (preference.value === "auto") applyTheme();
  });
  store.subscribe(refresh);
  initialization = refresh().finally(() => {
    isLoading.value = false;
  });
  return initialization;
}

function inspect(text) {
  return candidate(text, catalog, installed.value);
}

function previewTheme(text) {
  preview.value = text === null ? null : inspect(text).theme;
  applyTheme();
}

async function update(change) {
  storageError.value = "";
  try {
    await store.transaction(change, (state) => {
      preview.value = null;
      commit(state);
    });
    return true;
  } catch {
    storageError.value =
      "Could not save. Check available browser storage or reload and retry.";
    return false;
  }
}

function setTheme(id) {
  return update((state) => ({
    ...state,
    id: [...catalog, ...state.installed].some((t) => t.id === id) ? id : "auto",
  }));
}

function installTheme(text, expected) {
  return update((state) => {
    const { theme, previous } = candidate(text, catalog, state.installed);
    if (JSON.stringify(previous) !== JSON.stringify(expected))
      throw Error("Theme changed");
    const remaining = state.installed.filter((t) => t.id !== theme.id);
    return { installed: [...remaining, theme], id: theme.id };
  });
}

function removeTheme(id) {
  return update((state) => ({
    installed: state.installed.filter((t) => t.id !== id),
    id: state.id === id ? "auto" : state.id,
  }));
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
    inspect,
    installTheme,
    removeTheme,
    storageError: readonly(storageError),
    toggleDark: () => setTheme(isDark.value ? "light" : "dark"),
    cycleTheme: () => {
      const index = themes.value.findIndex(
        (theme) => theme.id === resolvedTheme.value,
      );
      setTheme(themes.value[(index + 1) % themes.value.length].id);
    },
  };
}
