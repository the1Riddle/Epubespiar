import { computed, shallowRef } from "vue";
import catalog from "virtual:themes";
import { parseTheme } from "./format.js";

export const themePrefix = "reader-palette:";
export const installed = shallowRef([]);
export const themes = computed(() => [...catalog, ...installed.value]);
export const themeOptions = computed(() => [
  { id: "auto", name: "System" },
  ...themes.value,
]);

export function findTheme(id) {
  return themes.value.find((theme) => theme.id === id);
}

export function normalizeTheme(id) {
  return findTheme(id) ? id : "auto";
}

export function resolveTheme(id, prefersDark) {
  return findTheme(id)?.id ?? (prefersDark ? "dark" : "light");
}

export function readThemes() {
  const palettes = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(themePrefix)) continue;
      try {
        const theme = parseTheme(localStorage.getItem(key));
        if (
          key === themePrefix + theme.id &&
          !catalog.some((item) => item.id === theme.id)
        )
          palettes.push(theme);
      } catch {
        // Ignore an incompatible or damaged palette without losing the others.
      }
    }
  } catch {
    // Built-in themes remain available when local storage is disabled.
  }
  installed.value = palettes;
}

export function candidate(text) {
  const theme = parseTheme(text);
  if (findTheme(theme.id))
    throw Error("That ID is already in use. Choose another theme ID.");
  return theme;
}

export function savePalette(text) {
  const theme = candidate(text);
  localStorage.setItem(themePrefix + theme.id, JSON.stringify(theme));
  readThemes();
  return theme.id;
}

export function deletePalette(id) {
  if (!installed.value.some((theme) => theme.id === id)) return;
  localStorage.removeItem(themePrefix + id);
  readThemes();
}
