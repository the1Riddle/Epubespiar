<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useTheme } from '../../../composables/useTheme.js';
import { maxBytes } from '../styles/themes/format.js';

const {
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

function submit(install) {
  restore();
  try {
    if (install) {
      installTheme(source.value);
      message.value = selected.value.name + ' installed and applied.';
      cancel();
    } else {
      previewTheme(source.value);
    }
  } catch (e) {
    error.value = e.message;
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

function remove() {
  if (!confirm('Remove ' + selected.value.name + ' and switch to System?'))
    return;
  try {
    removeTheme(currentTheme.value);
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
  <div class="manager">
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
          :disabled="!source.trim()"
          @click="preview ? restore() : submit(false)"
        >
          {{ preview ? 'End preview' : 'Preview' }}
        </button>
        <button
          class="primary"
          :disabled="!source.trim()"
          @click="submit(true)"
        >
          Install theme
        </button>
      </div>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
  </div>
</template>

<style scoped>
.manager {
  display: grid;
  gap: 12px;
  margin-top: 18px;
  font-size: 14px;
  overflow-wrap: anywhere;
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
