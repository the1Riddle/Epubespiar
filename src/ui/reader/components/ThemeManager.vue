<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useTheme } from '../../../composables/useTheme.js';
import { maxBytes, readerColors } from '../styles/themes/format.js';

const {
  inspect,
  storageError,
  installed,
  themes,
  currentTheme,
  preview,
  previewTheme,
  installTheme,
  removeTheme,
} = useTheme();
const selected = computed(() =>
  themes.value.find((t) => t.id === currentTheme.value),
);
const removable = computed(() =>
  installed.value.some((t) => t.id === currentTheme.value),
);
const editing = ref(false);
const source = ref('');
const error = ref('');
const message = ref('');

function restore() {
  warning.value = '';
  if (preview.value) previewTheme(null);
  error.value = '';
}
watch(source, restore, { flush: 'sync' });
onBeforeUnmount(restore);

function cancel() {
  restore();
  source.value = '';
  editing.value = false;
}

async function readFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  restore();
  source.value = '';
  try {
    if (file.size > maxBytes) throw Error('Themes must be 64 KB or smaller.');
    source.value = await file.text();
  } catch (e) {
    error.value = e.message;
  }
}

const saving = ref(false);
const warning = ref('');

// Resolve the same restricted colour syntax as the reader, including alpha.
function lowContrast(theme) {
  const base = themes.value.find((t) => t.id === theme.appearance);
  const vars = { ...base.variables, ...theme.variables, ...theme.reader, ...readerColors(theme, base) };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  function luminance(color) {
    ctx.fillStyle =
      color === 'var(--text-color)' ? vars['--text-color'] : color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (x) => {
      const c = x / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  luminance(theme.appearance === 'dark' ? 'black' : 'white');
  luminance(vars['--background-color']);
  const bg = luminance(vars['--epub-container-bg']);
  const fg = luminance(vars['--text-color']);
  return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) < 4.5;
}

async function submit(install) {
  restore();
  try {
    const text = source.value;
    const { theme, previous } = inspect(text);
    if (lowContrast(theme))
      warning.value =
        'Low contrast between text and page. Reading may be difficult.';
    if (!install) return previewTheme(text);
    if (
      previous &&
      !confirm(
        `Replace ${previous.name} (${previous.version || 'unversioned'}) with ${theme.name} (${theme.version})?`,
      )
    )
      return;
    if (warning.value && !confirm(warning.value + ' Install anyway?')) return;
    saving.value = true;
    if (!(await installTheme(text, previous))) return;
    message.value =
      theme.name + (previous ? ' updated.' : ' installed and applied.');
    cancel();
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}

function download() {
  const blob = new Blob([JSON.stringify(selected.value, null, 2)], {
    type: 'application/json',
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = selected.value.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function remove() {
  if (!confirm('Remove ' + selected.value.name + ' and switch to System?'))
    return;
  try {
    if (!(await removeTheme(currentTheme.value))) return;
    message.value = 'Theme removed. Following system appearance.';
  } catch (e) {
    error.value = e.message;
  }
}
watch(
  currentTheme,
  () => {
    message.value = '';
  },
  { flush: 'sync' },
);
</script>

<template>
  <div class="manager" :class="{ previewing: preview }">
    <template v-if="!editing">
      <p v-if="removable">
        Installed locally · {{ selected.id }}
        <span v-if="selected.author">by {{ selected.author }}</span>
      </p>
      <div class="actions">
        <button
          class="primary"
          @click="
            editing = true;
            message = '';
            error = '';
          "
        >
          Add theme
        </button>
        <a
          href="https://github.com/the1Riddle/Epubespiar/tree/main/themes"
          target="_blank"
          rel="noopener noreferrer"
          >Browse themes on GitHub ↗</a
        >
        <button v-if="selected" @click="download">Export JSON</button>
        <button v-if="removable" @click="remove">Remove theme</button>
      </div>
    </template>
    <template v-else>
      <label for="theme-json">Paste theme JSON or import a file</label>
      <input
        type="file"
        accept=".json,application/json"
        aria-label="Import theme file"
        @change="readFile"
      />
      <textarea
        id="theme-json"
        v-model="source"
        spellcheck="false"
        rows="5"
        placeholder="Paste JSON here"
      ></textarea>
      <p v-if="preview" role="status">
        Previewing {{ preview.name }} in this tab
      </p>
      <div class="actions">
        <button @click="cancel">Cancel</button>
        <button
          :disabled="saving || !source.trim()"
          @click="preview ? restore() : submit(false)"
        >
          {{ preview ? 'End preview' : 'Preview' }}
        </button>
        <button
          class="primary"
          :disabled="saving || !source.trim()"
          @click="submit(true)"
        >
          Install theme
        </button>
      </div>
    </template>
    <p v-if="warning" role="alert">{{ warning }}</p>
    <p v-if="storageError" role="alert">{{ storageError }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
  </div>
</template>

<style scoped>
.manager:has([role='alert']), .manager.previewing {
  --input-bg: white;
  --border-color: #607086;
  --accent: #225595;
  --button-hover-bg: #e4efff;
  background: #f4f7fc;
  color: #162236;
  border-radius: 8px;
  padding: 12px;
  color-scheme: light;
}
.manager {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-top: 18px;
  font-size: 14px;
  overflow-wrap: anywhere;
}
a {
  color: inherit;
  align-self: center;
  padding: 8px 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
button,
textarea {
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  color: inherit;
  padding: 9px 12px;
}
button {
  cursor: pointer;
  font: inherit;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
.primary,
button:hover {
  border-color: var(--accent);
  background: var(--button-hover-bg);
}
textarea,
input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  resize: vertical;
}
p {
  margin: 0;
}
[role='alert'] {
  border-left: 3px solid #e05b45;
  padding-left: 10px;
}
</style>
