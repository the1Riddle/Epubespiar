<template>
  <div class="paged-viewport">
    <div class="page-area" ref="viewport" @click="followLink">
      <div ref="surface" class="spread" :style="spreadStyle" :data-stride="stride">
        <article v-for="[index, chapter] in mounted" :key="index"
          :data-chapter-index="index" :data-page="firstPage(index)"
          :style="clip(index)" :ref="el => setArticle(index, el)">
          <button v-if="chapter.error" @click="retry(index)">Could not load chapter. Retry</button>
          <ChapterContent v-else :style="{ marginLeft: -firstPage(index) * pitch + 'px' }"
            :book-styles="chapter.styles" :content-html="chapter.body"
            :is-trusted-object-url="manager.isTrusted" :font-size="fontSize * zoomLevel"
            :font-weight="fontWeight" :font-family="fontFamily" />
        </article>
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
import { measureChapter, prepareArtwork } from '../../../services/pagination/paginator.js';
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
let turns, finishTurn;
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
const firstPage = index => leaves.value.find(l => l.index === index)?.page ?? 0;

function clip(index) {
  const slot = leaves.value.findIndex(l => l.index === index);
  const count = leaves.value.filter(l => l.index === index).length;
  return {
    visibility: slot < 0 ? 'hidden' : 'visible',
    left: Math.max(0, slot) * pitch.value + pad.value + 'px',
    width: Math.max(1, count) * pitch.value - 2 * pad.value + 'px',
  };
}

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
  for (const i of required) {
    if (i + 1 < props.chapters.length) wanted.add(i + 1);
    if (i > 0) wanted.add(i - 1);
  }
  for (const i of mounted.keys()) if (!required.has(i)) mounted.delete(i);
  manager.request(wanted, publish, required);
  for (const i of required) {
    const chapter = manager.get(i);
    if (chapter && !mounted.has(i)) publish(i, chapter);
  }
}

const prepared = new WeakSet();
function measure(index) {
  if (mounted.get(index)?.error) return { count: 1, locate: () => 0, offset: () => 0 };
  const root = articles.get(index)?.querySelector('.chapter-content-host')?.shadowRoot?.querySelector('.chapter-content');
  if (!root) return;
  // Image load events stay inside the ShadowRoot. Coalesce late dimensions
  // into the same offset-preserving pass used for font and viewport changes.
  if (!prepared.has(root)) {
    prepareArtwork(root);
    root.addEventListener('load', reflow, true);
    root.addEventListener('error', reflow, true);
    prepared.add(root);
  }
  return measureChapter(root, pitch.value);
}

function schedule() {
  // View transitions can suspend animation frames until the DOM update
  // resolves. Vue's tick still runs and gives us the newly mounted chapter.
  if (finishTurn && !stopped) return nextTick(render);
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
    request([target.index, result.missing]);
    return;
  }
  const { index, page, count } = result.leaves[0];
  const entry = props.chapters[index];
  const fraction = page / count;
  leaves.value = result.leaves;
  const progress = incoming?.scrollPercentage ?? pageProgress(result.leaves, pending.direction);
  saved = {
    version: 3, readingMode: 'paged', layout: props.layout, chapterHref: entry.href, chapterIndex: index,
    layoutKey: incoming?.layoutKey, block: incoming?.block, blockOffset: incoming?.blockOffset,
    mediaFraction: incoming?.mediaFraction,
    contentOffset: destination?.contentOffset ?? incoming?.contentOffset ?? read(index).offset(page),
    chapterProgress: incoming?.chapterProgress ?? fraction, scrollPercentage: progress,
  };
  pending = null;
  if (finishTurn) {
    nextTick(finishTurn);
    finishTurn = null;
  }
  busy.value = false;
  request(result.leaves.map(l => l.index));
  emit('content-scroll', { chapterIndex: index, progress });
}

// Exclude the visible leaves, as the virtual scroller excludes its viewport.
// A different line wrap must not send progress backwards on a forward turn.
function pageProgress(window, direction) {
  const edge = (leaf, end) => {
    const { start, end: limit } = props.chapters[leaf.index];
    return start + (limit - start) * (leaf.page + end) / leaf.count;
  };
  const before = edge(window[0], 0);
  const after = props.chapters.at(-1).end - edge(window.at(-1), 1);
  if (!before) return 1;
  if (!after) return 100;
  const value = Math.max(1, Math.min(99, Math.round(100 * before / (before + after))));
  const prior = saved?.scrollPercentage ?? value;
  if (direction === 1) return Math.max(value, prior);
  if (direction === -1) return Math.min(value, prior);
  return value;
}

function go(target) {
  if (stopped || !target || !props.chapters[target.index]) return;
  pending = target;
  busy.value = true;
  if (!mounted.has(target.index)) request([target.index]);
  schedule();
}

function target(direction) {
  return direction < 0 ? previous.value : next.value;
}

function commit(direction) {
  if (stopped || busy.value || !target(direction)) return Promise.resolve();
  return new Promise(resolve => {
    finishTurn = resolve;
    go({ ...target(direction), direction });
  });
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

function reflow() {
  if (stopped || !width.value) return;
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
  if (!href) {
    // A click in the facing page marks it for a later layout change without
    // shifting the current spread or intercepting selection and links.
    if (busy.value || leaves.value.length !== 2 || window.getSelection()?.toString()) return;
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
    direction => !busy.value && !!target(direction), commit);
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
  finishTurn?.();
  finishTurn = null;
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
.spread[data-stride="2"]::after { content: ''; position: absolute; inset: 0 50% 0 auto; width: 1px; background: var(--border-color, #ccc); }
article { position: absolute; top: var(--pad); height: var(--leaf-height); overflow: clip; }
.chapter-content-host { width: var(--leaf-width); }
nav { display: flex; align-items: center; justify-content: center; gap: 16px; min-height: 44px; font-size: 13px; font-variant-numeric: tabular-nums; }
button { color: inherit; background: transparent; border: none; cursor: pointer; min-width: 44px; height: 44px; font-size: 18px; }
button:disabled { opacity: .35; cursor: default; }
button:not(:disabled):hover { background: var(--hover-bg-color, #8882); }
</style>
