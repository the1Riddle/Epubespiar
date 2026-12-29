<template>
  <div class="epub-renderer" ref="rendererContainer">
    <div v-if="!isBookLoaded" class="welcome-screen">
      <div class="welcome-content">
        <div class="book-icon">
          <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" fill="currentColor" viewBox="0 0 16 16">
            <path d="M1 2.828c.885-.37 2.154-.769 3.388-.893 1.33-.134 2.458.063 3.112.752v9.746c-.935-.53-2.12-.603-3.213-.493-1.18.12-2.37.461-3.287.811V2.828zm7.5-.141c.654-.689 1.782-.886 3.112-.752 1.234.124 2.503.523 3.388.893v9.923c-.918-.35-2.107-.692-3.287-.81-1.094-.111-2.278-.039-3.213.492V2.687zM8 1.783C7.015.936 5.587.81 4.287.94c-1.514.153-3.042.672-3.994 1.105A.5.5 0 0 0 0 2.5v11a.5.5 0 0 0 .707.455c.882-.4 2.303-.881 3.68-1.02 1.409-.142 2.59.087 3.223.877a.5.5 0 0 0 .78 0c.633-.79 1.814-1.019 3.222-.877 1.378.139 2.8.62 3.681 1.02A.5.5 0 0 0 16 13.5v-11a.5.5 0 0 0-.293-.455c-.952-.433-2.48-.952-3.994-1.105C10.413.809 8.985.936 8 1.783z"/>
          </svg>
        </div>
        <h2>Welcome to Flanreader</h2>
        <p>Drop an EPUB file here or click "Open EPUB" to start reading</p>
      </div>
    </div>

    <div v-else-if="isLoading" class="loading-screen">
      <div class="loading-spinner"></div>
      <p>Loading book content...</p>
    </div>

    <div
      v-else
      id="book-content"
      ref="bookContent"
      @scroll.passive="handleScroll"
      @click="handleContentClick"
    >
      <div class="zoom-space" :class="{ compact }" :style="{
        width: viewportWidth ? `${viewportWidth}px` : '100%',
        height: `${scaledContentHeight}px`,
      }">
        <div ref="contentWrapper" class="content-wrapper" :style="{
          transform: `scale(${zoomLevel})`,
          '--reader-zoom': zoomLevel,
          '--chapter-page-height': `${viewportHeight / zoomLevel}px`,
        }">
          <article
            v-for="(chapter, index) in chapters"
            :key="index"
            v-memo="[mounted.get(index), fontSize, fontWeight, fontFamily]"
            :style="placeholder(index)"
            :data-chapter-index="index"
            :id="`chapter-${index}`"
            class="chapter-section"
            :ref="(el) => setChapterRef(index, el)"
          >
            <button v-if="mounted.get(index)?.error" @click="manager.retry(index)">
              Could not load this chapter. Retry
            </button>
            <chapter-content v-else-if="mounted.has(index)"
              data-shadow-host="chapter-content"
              :book-styles="mounted.get(index).styles"
              :is-trusted-object-url="manager.isTrusted"
              :content-html="getHighlightedChapterContent(mounted.get(index))"
              :font-size="fontSize"
              :font-weight="fontWeight"
              :font-family="fontFamily"
            />

            <div v-if="index === chapters.length - 1" class="chapter-divider">••• The End •••</div>
          </article>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, nextTick, watch, onBeforeUnmount } from 'vue';
import { useVirtualChapters } from '../../../composables/reader/useVirtualChapters.js';
import ChapterContent from './ChapterContent.vue';

export default {
  components: {
    ChapterContent
  },
  props: {
    isLoading: { type: Boolean, default: false },
    isBookLoaded: { type: Boolean, default: false },
    zoomLevel: { type: Number, default: 1 },
    fontSize: { type: Number, default: 16 },
    fontWeight: { type: String, default: '400' },
    fontFamily: { type: String, default: 'default' },
    chapters: { type: Array, default: () => [] },
    manager: Object,
    fullBook: Boolean
  },
  emits: ['content-scroll', 'navigate-internal'],
  setup(props, { emit, expose }) {
    const rendererContainer = ref(null);
    const bookContent = ref(null);
    const chapterRefs = new Map();
    const contentWrapper = ref(null);
    const scaledContentHeight = ref(0);
    const viewportHeight = ref(0);
    // Apply width and padding together so the reader can locate the visible
    // text in the old layout before Vue rewraps it for the new viewport.
    const viewportWidth = ref(0);
    const compact = ref(false);
    const updateViewport = () => {
      viewportWidth.value = bookContent.value?.clientWidth || 0;
      viewportHeight.value = bookContent.value?.clientHeight || 0;
      compact.value = window.matchMedia('(max-width: 767px)').matches;
    };
    const viewportObserver = new ResizeObserver(updateViewport);
    watch(bookContent, element => {
      viewportObserver.disconnect();
      if (element) viewportObserver.observe(element);
      updateViewport();
    }, { flush: 'post' });
    const updateContentHeight = () => {
      scaledContentHeight.value = (contentWrapper.value?.offsetHeight || 0) * props.zoomLevel;
    };
    const contentObserver = new ResizeObserver(updateContentHeight);
    watch(contentWrapper, element => {
      contentObserver.disconnect();
      if (element) contentObserver.observe(element);
      updateContentHeight();
    }, { flush: 'post' });
    watch(() => props.zoomLevel, async () => {
      updateContentHeight();
      await nextTick();
      handleScroll();
    });
    onBeforeUnmount(() => {
      contentObserver.disconnect();
      viewportObserver.disconnect();
    });

    const report = (chapterIndex, progress, moved) => emit('content-scroll', { progress, chapterIndex, moved });

    const { mounted, placeholder, setChapterRef, scrollToChapter, position, handleScroll } =
      useVirtualChapters(props, bookContent, chapterRefs, updateContentHeight, report, viewportWidth);

    // A shorter viewport can move the end of the book without resizing
    // any chapter or firing a scroll event. Recheck the visible window.
    watch(viewportHeight, handleScroll, { flush: 'post' });

    const escapeHtml = (value) => value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const highlightCode = (codeText) => {
      const placeholders = [];
      const storeToken = (tokenClass) => (match) => {
        const placeholder = `__TOKEN_${placeholders.length}__`;
        placeholders.push(`<span class="syntax-${tokenClass}">${match}</span>`);
        return placeholder;
      };

      const keywordPattern = /\b(?:if|else|for|while|do|switch|case|default|break|continue|return|try|catch|finally|throw|new|class|function|const|let|var|import|export|from|as|public|private|protected|static|async|await|true|false|null|undefined|this|super)\b/g;
      const builtinPattern = /\b(?:print|printf|console|log|warn|error|len|size|map|filter|reduce|push|pop|shift|unshift|join|split|parseInt|parseFloat|Math|Date|String|Number|Boolean|Array|Object|Set|Map|Promise)\b/g;

      let highlighted = escapeHtml(codeText);
      highlighted = highlighted.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*/g, storeToken('comment'));
      highlighted = highlighted.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, storeToken('string'));
      highlighted = highlighted.replace(/\b(?:0x[a-fA-F0-9]+|\d*\.?\d+(?:[eE][+-]?\d+)?)\b/g, storeToken('number'));
      highlighted = highlighted.replace(keywordPattern, storeToken('keyword'));
      highlighted = highlighted.replace(builtinPattern, storeToken('builtin'));

      placeholders.forEach((token, index) => {
        highlighted = highlighted.replaceAll(`__TOKEN_${index}__`, token);
      });

      return highlighted;
    };

    const fragmentFromHtml = (html) => {
      const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
      const wrapper = parsed.body.firstElementChild;
      const fragment = document.createDocumentFragment();
      while (wrapper && wrapper.firstChild) fragment.appendChild(wrapper.firstChild);
      return fragment;
    };

    const highlightCodeBlocks = (html) => {
      if (!html || (!html.includes('<code') && !html.includes('<pre'))) {
        return html || '';
      }

      const doc = new DOMParser().parseFromString(html, 'text/html');

      doc.body.querySelectorAll('pre code, code').forEach((node) => {
        const content = node.textContent || '';
        if (!content.trim()) return;
        node.replaceChildren(fragmentFromHtml(highlightCode(content)));
        node.classList.add('syntax-highlighted');
      });

      return doc.body.innerHTML;
    };

    const highlighted = new WeakMap();
    const getHighlightedChapterContent = chapter => {
      if (!highlighted.has(chapter)) highlighted.set(chapter, highlightCodeBlocks(chapter.body));
      return highlighted.get(chapter);
    };

    const handleContentClick = (event) => {
      const eventPath = typeof event.composedPath === 'function' ? event.composedPath() : [];
      const anchorFromPath = eventPath.find((node) => node?.tagName === 'A');
      const anchor = anchorFromPath || event.target.closest?.('a');
      if (!anchor) return;

      const href = anchor.getAttribute('href');
      if (!href) return;

      const isExternal = href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:');
      if (isExternal) return;

      event.preventDefault();

      // Resolve against the reader article outside the publisher's shadow tree.
      const chapterRoot = event.target.closest?.('article.chapter-section[data-chapter-index]');
      const chapterIndex = Number(chapterRoot?.dataset.chapterIndex ?? 0);
      emit('navigate-internal', { href, chapterIndex });
    };

    const getContentElement = () => bookContent.value;

    expose({
      position,
      scrollToChapter,
      getContentElement
    });

    return {
      rendererContainer,
      contentWrapper, scaledContentHeight, viewportHeight, viewportWidth, compact,
      bookContent,
      setChapterRef,
      mounted, placeholder,
      getHighlightedChapterContent,
      handleScroll,
      handleContentClick
    };
  }
};
</script>

<style scoped>
.epub-renderer {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
  background: var(--background-color, #ffffff);
  color: var(--text-color, #1a1a1a);
  overflow: hidden;
}

.welcome-screen,
.loading-screen {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 24px;
}

.welcome-content {
  text-align: center;
  max-width: 600px;
}

.book-icon {
  color: var(--hover-outline-color, #10b981);
  margin-bottom: 24px;
  animation: float 3s ease-in-out infinite;
}

@keyframes float {
  0%, 100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-10px);
  }
}

.welcome-content h2 {
  font-size: 32px;
  font-weight: 700;
  margin-bottom: 12px;
}

.welcome-content > p {
  font-size: 16px;
  color: var(--text-secondary, #6b7280);
}

.loading-spinner {
  width: 36px;
  height: 36px;
  border: 4px solid var(--spinner-bg, rgba(16, 185, 129, 0.2));
  border-top-color: var(--hover-outline-color, #10b981);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
  margin-bottom: 12px;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

#book-content {
  overflow-anchor: none;
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  min-height: 0;
  position: relative;
  scrollbar-gutter: stable;
}

.zoom-space {
  position: relative;
  overflow: clip;
}

.content-wrapper {
  position: absolute;
  top: 0;
  left: 50%;
  translate: -50% 0;
  transform-origin: top center;
  /* Fit the scaled page inside the scrollport before the browser wraps text. */
  max-width: min(980px, 100% / var(--reader-zoom));
  margin: 0 auto;
  width: 100%;
  background: transparent;
}

.chapter-section {
  box-sizing: border-box;
  display: flow-root;
  overflow-wrap: anywhere;
  min-height: var(--chapter-page-height, 0px);
  padding: 24px 56px 48px;
  background: var(--epub-container-bg, white);
}

.chapter-section + .chapter-section {
  margin-top: 20px;
}

.chapter-header h2 {
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 18px;
  border-bottom: 1px solid var(--border-color, #d1d5db);
  padding-bottom: 10px;
}

.chapter-content {
  line-height: 1.7;
}

.chapter-content :deep(h1),
.chapter-content :deep(h2),
.chapter-content :deep(h3),
.chapter-content :deep(h4),
.chapter-content :deep(h5),
.chapter-content :deep(h6) {
  margin-top: 1.6em;
  margin-bottom: 0.7em;
}

.chapter-content :deep(p) {
  margin-bottom: 1em;
}

.chapter-content :deep(img),
.chapter-content :deep(svg),
.chapter-content :deep(video),
.chapter-content :deep(canvas) {
  max-width: 100%;
  height: auto;
}

.chapter-content :deep(table) {
  width: 100%;
  overflow-x: auto;
  display: block;
}

.chapter-content :deep(a) {
  color: var(--epub-text-color, #10b981);
  text-decoration: none;
}

.chapter-divider {
  text-align: center;
  padding: 24px 0 14px;
  opacity: 0.5;
  letter-spacing: 5px;
}

.compact .chapter-section {
  padding: 16px min(14px, 14px / var(--reader-zoom)) 40px;
}

@media (max-width: 767px) {
  .chapter-header h2 {
    font-size: 20px;
  }
}
@media print {
  .epub-renderer, #book-content, .zoom-space {
    display: block;
    height: auto !important;
    width: 100% !important;
    overflow: visible;
  }

  .content-wrapper {
    position: static;
    translate: none;
    transform: none !important;
    max-width: none;
    padding: 0;
  }

  .chapter-section, .compact .chapter-section {
    min-height: 0;
    padding: 0;
  }
  .chapter-section + .chapter-section {
    margin-top: 0;
    break-before: page;
  }
}
</style>
