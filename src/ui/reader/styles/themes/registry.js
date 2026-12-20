import { computed, shallowRef } from "vue";
import catalog from "virtual:themes";

export const installed = shallowRef([]);
export const themes = computed(() => [...catalog, ...installed.value]);
export const themeOptions = computed(() => [
  { id: "auto", name: "System" },
  ...themes.value,
]);

export function findTheme(id) {
  return themes.value.find((theme) => theme.id === id);
}

export function resolveTheme(id, prefersDark) {
  return findTheme(id)?.id ?? (prefersDark ? "dark" : "light");
}

export { catalog };
