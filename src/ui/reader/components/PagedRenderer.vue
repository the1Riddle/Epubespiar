<template>
  <div class="paged-viewport">
    <div class="page-area" ref="viewport" @click="followLink">
      <div ref="surface" class="spread" :style="spreadStyle" :data-stride="stride">
        <div v-for="{ key, index, chapter, page, style, face } in panels" :key="key"
          class="leaf" :class="face" :style="style" :inert="!!face">
          <article v-if="chapter" :data-chapter-index="index" :data-page="page"
            :ref="el => key === index && setArticle(index, el)">
            <button v-if="chapter.error" @click="retry(index)">Could not load chapter. Retry</button>
            <ChapterContent v-else :style="{ marginLeft: -page * pitch + 'px' }"
              :book-styles="chapter.styles" :content-html="chapter.body"
              :is-trusted-object-url="manager.isTrusted" :font-size="fontSize * zoomLevel"
              :font-weight="fontWeight" :font-family="fontFamily" />
          </article>
        </div>
      </div>
    </div>
    <nav aria-label="Page navigation">
      <button :disabled="busy || !previous" @click="turn(-1)" aria-label="Previous page">←</button>
      <span aria-live="polite">{{ label }}</span>
      <button :disabled="busy || !next" @click="turn(1)" aria-label="Next page">→</button>
    </nav>
  </div>
</template>

<script>
export const paginationReady = true;
</script>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue';
import ChapterContent from './ChapterContent.vue';
import { getHighlightedChapterContent } from '../../../services/reading/highlight.js';
import { measureChapter, prepareArtwork, sizeIllustrations } from '../../../services/pagination/paginator.js';
import { pageWindow, turnTarget } from '../../../services/pagination/pageWindow.js';
import { createPageTurn } from '../../../services/pagination/pageTurn.js';
import '../../../services/pagination/turn.css';
import pageCss from '../../../services/pagination/pages.css?inline';

defineOptions({ inheritAttrs: false });
const props = defineProps({
  chapters: Array, manager: Object, layout: String, pageTransition: String,
  fontSize: Number, fontWeight: String, fontFamily: String, zoomLevel: Number,
});
const emit = defineEmits(['content-scroll', 'navigate-internal']);
const viewport = ref(null);
const surface = ref(null);
let turns;
const width = ref(0), height = ref(0);
const stride = computed(() => props.layout === 'single' ? 1 :
  width.value >= (props.layout === 'spread' ? 640 : 900) ? 2 : 1);
const pitch = computed(() => Math.min(820, Math.floor((width.value - 16) / stride.value)));
const pad = computed(() => Math.min(28, Math.floor(pitch.value / 16)));
const spreadStyle = computed(() => ({
  width: stride.value * pitch.value + 'px',
  '--leaf-width': pitch.value - 2 * pad.value + 'px',
  '--leaf-gap': 2 * pad.value + 'px',
  '--leaf-height': Math.max(1, height.value - 2 * pad.value) + 'px',
  '--pad': pad.value + 'px',
}));

const articles = new Map();
const mounted = shallowReactive(new Map());
const leaves = shallowRef([]);
const busy = ref(true);
const previous = computed(() => turnTarget(leaves.value, -1, props.chapters.length));
const next = computed(() => turnTarget(leaves.value, 1, props.chapters.length));
const label = computed(() => {
  const [a, b] = leaves.value;
  if (!a) return 'Preparing pages…';
  const chapter = leaf => 'Ch. ' + (leaf.index + 1) + ' · ';
  const number = leaf => (leaf.page + 1) + '/' + leaf.count;
  if (!b) return chapter(a) + number(a);
  if (a.index === b.index) return chapter(a) + (a.page + 1) + '–' + number(b);
  return chapter(a) + number(a) + '   /   ' + chapter(b) + number(b);
});
// Reuse the measured chapter for its first face. Only simultaneous views
// of different columns of that same chapter need a temporary second host.
const preview = shallowRef(null);
const panels = computed(() => {
  const list = [];
  const used = new Set();
  function panel(leaf, slot, count, face) {
    const index = leaf?.index;
    const key = index == null || used.has(index) ? face : index;
    used.add(index);
    const style = slot < 0 ? null : {
      left: slot * pitch.value + 'px', width: count * pitch.value + 'px',
    };
    list.push({ key, index, chapter: mounted.get(index), page: leaf?.page ?? 0, face, style });
  }
  leaves.value.forEach((leaf, slot, all) => {
    if (!used.has(leaf.index)) panel(leaf, slot, all.filter(l => l.index === leaf.index).length);
  });
  if (preview.value) {
    const { direction, pages } = preview.value;
    const side = direction > 0 ? stride.value - 1 : 0;
    panel(pages[side], side, 1, 'under');
    if (stride.value === 2) panel(pages[1 - side], 1 - side, 1, 'reverse');
    else if (props.pageTransition === 'flip') panel(leaves.value[0], 0, 1, 'reverse');
  }
  // Keep newly requested chapters measurable until the window is known.
  for (const index of mounted.keys()) if (!used.has(index)) panel({ index }, -1, 1, 'measuring');
  return list;
});

let stopped = false, frame = 0, saved = props.manager.position;
let pending = null;
let required = new Set();
const manager = props.manager;
function setArticle(index, el) {
  if (el) articles.set(index, el);
  else articles.delete(index);
}

function publish(index, chapter) {
  if (stopped || !required.has(index)) return;
  mounted.set(index, chapter.error ? chapter : {
    sizes: new Map(),
    body: getHighlightedChapterContent(chapter),
    styles: [...chapter.styles, { css: pageCss }],
  });
  nextTick(schedule);
}

// Only visible chapters are mandatory. The manager can evict adjacent
// speculative chapters under its normal resource budget.
function request(indices) {
  required = new Set(indices);
  const wanted = new Set(required);
  if (!pending?.preview) {
    for (const i of required) {
      if (i + 1 < props.chapters.length) wanted.add(i + 1);
      if (i > 0) wanted.add(i - 1);
    }
  }
  for (const i of mounted.keys()) if (!required.has(i)) mounted.delete(i);
  manager.request(wanted, publish, required);
  for (const i of required) {
    const chapter = manager.get(i);
    if (chapter && !mounted.has(i)) publish(i, chapter);
  }
}

const prepared = new WeakSet();
const sizing = new WeakSet();
const content = article => article?.querySelector('.chapter-content-host')?.shadowRoot?.querySelector('.chapter-content');
function measure(index) {
  if (mounted.get(index)?.error) return { count: 1, locate: () => 0, offset: () => 0 };
  const root = content(articles.get(index));
  if (!root || sizing.has(root)) return;
  // Image load events stay inside the ShadowRoot. Coalesce late dimensions
  // into the same offset-preserving pass used for font and viewport changes.
  if (!prepared.has(root)) {
    prepareArtwork(root);
    root.addEventListener('load', reflow, true);
    root.addEventListener('error', reflow, true);
    prepared.add(root);
    if (!root.classList.contains('reader-artwork') && root.querySelector('img[src]')) {
      sizing.add(root);
      sizeIllustrations(root, mounted.get(index).sizes).finally(() => {
        sizing.delete(root);
        if (root.isConnected) schedule();
      });
      return;
    }
  }
  return measureChapter(root, pitch.value);
}

function schedule() {
  if (!stopped && !frame) frame = requestAnimationFrame(render);
}

function render() {
  frame = 0;
  if (!pending || !width.value || !height.value || stopped) return;
  const chapter = measure(pending.index);
  if (!chapter) return;
  const incoming = pending.location;
  const destination = incoming?.fragment && chapter.fragmentLocation?.(incoming.fragment);
  const target = incoming ? { ...pending, page: destination?.page ?? chapter.locate(incoming) } : pending;
  const read = index => index === target.index ? chapter : measure(index);
  const result = pageWindow(target, stride.value, props.chapters.length, read);
  if (result.missing != null) {
    request([...keepCurrent(), target.index, result.missing]);
    return;
  }
  if (pending.preview) {
    const { direction, preview: ready } = pending;
    pending = null;
    preview.value = { direction, pages: result.leaves };
    nextTick(() => {
      if (stopped || !preview.value) return;
      // Simultaneous views of separate columns must use the same geometry.
      for (const el of surface.value.querySelectorAll('.leaf[inert] article')) {
        const index = Number(el.dataset.chapterIndex);
        const root = content(el);
        if (!root || prepared.has(root)) continue;
        prepareArtwork(root);
        sizeIllustrations(root, mounted.get(index).sizes);
      }
      ready();
    });
    return;
  }
  const { index, page, count } = result.leaves[0];
  const entry = props.chapters[index];
  const fraction = page / count;
  leaves.value = result.leaves;
  const progress = pageProgress(result.leaves, pending.direction, incoming?.scrollPercentage);
  saved = {
    version: 3, readingMode: 'paged', layout: props.layout, chapterHref: entry.href, chapterIndex: index,
    layoutKey: incoming?.layoutKey, block: incoming?.block, blockOffset: incoming?.blockOffset,
    mediaFraction: incoming?.mediaFraction,
    contentOffset: destination?.contentOffset ?? incoming?.contentOffset ?? read(index).offset(page),
    chapterProgress: incoming?.chapterProgress ?? fraction, scrollPercentage: progress,
  };
  pending = null;
  busy.value = false;
  request(visibleIndices());
  emit('content-scroll', { chapterIndex: index, progress });
}

// Exclude the visible leaves, as the virtual scroller excludes its viewport.
// A different line wrap must not send progress backwards on a forward turn.
function pageProgress(window, direction, restored) {
  const edge = (leaf, end) => {
    const { start, end: limit } = props.chapters[leaf.index];
    return start + (limit - start) * (leaf.page + end) / leaf.count;
  };
  const before = edge(window[0], 0);
  const after = props.chapters.at(-1).end - edge(window.at(-1), 1);
  // A resize can reveal the last page or move it off the current spread.
  // Only a spread containing the end of the book can be complete.
  if (!after) return 100;
  if (!before) return 1;
  if (restored > 0 && restored < 100) return restored;
  // Keep sub-percent turns visible in long books. Reserve 100 for the end.
  const value = 1 + 98 * before / (before + after);
  const prior = saved?.scrollPercentage ?? value;
  if (direction === 1) return Math.max(value, prior);
  if (direction === -1) return Math.min(value, prior);
  return value;
}

// Hold both sides of a moving sheet until it lands or the reader cancels.
const visibleIndices = () => leaves.value.map(l => l.index);
const keepCurrent = () => pending?.preview ? visibleIndices() : [];

function go(target) {
  if (stopped || !target || !props.chapters[target.index]) return;
  pending = target;
  busy.value = true;
  if (!mounted.has(target.index)) request([...keepCurrent(), target.index]);
  schedule();
}

function target(direction) {
  return direction < 0 ? previous.value : next.value;
}

function stage(direction, ready) {
  go({ ...target(direction), direction, preview: ready });
}

function finish(direction) {
  if (stopped) return;
  preview.value = null;
  if (!direction) {
    pending = null;
    busy.value = false;
    request(visibleIndices());
    if (deferred) reflow();
  } else {
    // Read offsets only after Vue removes transforms from the measured hosts.
    pending = { ...target(direction), direction };
    busy.value = true;
    if (!mounted.has(pending.index)) request([pending.index]);
    nextTick(render);
  }
  deferred = false;
}

function turn(direction) {
  turns?.turn(direction);
}

function scrollToChapter(index, fragment) {
  turns?.cancel();
  go({ index, location: { fragment } });
}

function retry(index) {
  pending = { index, page: 0 };
  busy.value = true;
  manager.retry(index);
}

// Image and font events may arrive while the sheet is above the current page.
let deferred = false;
function reflow() {
  if (stopped || !width.value) return;
  if (preview.value || pending?.preview) {
    deferred = true;
    return;
  }
  if (!pending) {
    const index = saved && props.chapters[saved.chapterIndex]?.href === saved.chapterHref
      ? saved.chapterIndex
      : Math.max(0, props.chapters.findIndex(c => c.href === saved?.chapterHref));
    pending = { index, location: saved || {} };
    busy.value = !leaves.value.length;
    if (!mounted.has(index)) request([index]);
  }
  schedule();
}

function followLink(event) {
  const link = event.composedPath().find(node => node.localName === 'a');
  const href = link?.getAttribute('href');
  if (busy.value) {
    event.preventDefault();
    return;
  }
  if (!href) {
    // A click in the facing page marks it for a later layout change without
    // shifting the current spread or intercepting selection and links.
    if (leaves.value.length !== 2 || window.getSelection()?.toString()) return;
    const x = event.clientX - surface.value.getBoundingClientRect().left;
    const leaf = leaves.value[Math.floor(x / pitch.value)];
    if (!leaf) return;
    const { index, page, count } = leaf;
    saved = {
      version: 3, readingMode: 'paged', layout: props.layout,
      chapterIndex: index, chapterHref: props.chapters[index].href,
      contentOffset: measure(index).offset(page), chapterProgress: page / count,
      scrollPercentage: saved.scrollPercentage,
    };
    emit('content-scroll', { chapterIndex: index, progress: saved.scrollPercentage });
    return;
  }
  if (/^(https?:|mailto:)/i.test(href)) return;
  event.preventDefault();
  emit('navigate-internal', { href, chapterIndex: Number(event.target.closest('article').dataset.chapterIndex) });
}

let observer;
onMounted(() => {
  turns = createPageTurn(surface.value, () => props.pageTransition,
    direction => !busy.value && !!target(direction), stage, finish);
  observer = new ResizeObserver(([{ contentRect }]) => {
    turns.cancel();
    width.value = Math.floor(contentRect.width);
    height.value = Math.floor(contentRect.height);
    reflow();
  });
  observer.observe(viewport.value);
  document.fonts?.addEventListener('loadingdone', reflow);
});
watch(() => props.pageTransition, () => turns?.cancel());
watch(() => [props.layout, props.fontSize, props.fontWeight, props.fontFamily, props.zoomLevel], () => {
  turns?.cancel();
  reflow();
}, { flush: 'post' });
onBeforeUnmount(() => {
  stopped = true;
  turns?.dispose();
  cancelAnimationFrame(frame);
  observer?.disconnect();
  document.fonts?.removeEventListener('loadingdone', reflow);
  manager.request([], () => {});
});
defineExpose({ position: () => saved, scrollToChapter, turn, getContentElement: () => viewport.value });
</script>

<style scoped>
.paged-viewport { flex: 1; min-width: 0; display: flex; flex-direction: column; color: var(--text-color); background: var(--background-color); }
.page-area { flex: 1; min-height: 0; padding: 0; overflow: hidden; }
.spread { height: 100%; margin: auto; position: relative; background: var(--epub-container-bg, white); }
.spread[data-stride="2"]::after { content: ''; position: absolute; inset: 0 auto 0 50%; width: 28px; margin-left: -14px; pointer-events: none; background: linear-gradient(90deg, transparent, #0002 50%, transparent); }
.leaf { position: absolute; height: 100%; }
.measuring { visibility: hidden; width: calc(var(--leaf-width) + var(--leaf-gap)); }
article { position: absolute; inset: var(--pad); overflow: clip; }
.chapter-content-host { width: var(--leaf-width); }
nav { display: flex; align-items: center; justify-content: center; gap: 16px; min-height: 44px; font-size: 13px; font-variant-numeric: tabular-nums; }
button { color: inherit; background: transparent; border: none; cursor: pointer; min-width: 44px; height: 44px; font-size: 18px; }
button:disabled { opacity: .35; cursor: default; }
button:not(:disabled):hover { background: var(--hover-bg-color, #8882); }
</style>
