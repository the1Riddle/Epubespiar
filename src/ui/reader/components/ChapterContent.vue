<template>
  <div ref="host" class="chapter-content-host" :data-custom-font="fontFamily !== 'default'" :data-appearance="isDark ? 'dark' : 'light'" :style="{ '--chapter-font-size': `${fontSize}px`, '--chapter-font-weight': fontWeight, '--chapter-font-family': fontFamily === 'default' ? null : fontFamily }"></div>
</template>

<script setup>
import { onMounted, ref, watch } from 'vue';
import { renderChapter } from '../../../services/epubProcesor/renderChapter.js';
import { useTheme } from '../../../composables/useTheme.js';
import chapterStyles from '../styles/shadow-content.css?inline';

const { isDark } = useTheme();

const props = defineProps({
  bookStyles: { type: Array, default: () => [] },
  contentHtml: { type: String, default: '' },
  isTrustedObjectUrl: { type: Function, default: () => false },
  fontSize: { type: Number, default: 16 },
  fontWeight: { type: String, default: '400' },
  fontFamily: { type: String, default: 'default' }
});

const host = ref(null);
let shadowRootRef = null;

// An absolutely positioned wrapper with only an absolute image can shrink
// to zero. In that case the reader's max-width: 100% also becomes zero.
function fitCollapsedPage(content) {
  const images = content.querySelectorAll('img[src]');
  if (!images.length || content.textContent.trim()) return;
  const image = Array.from(images).find(img => img.getClientRects().length);
  if (!image || image.offsetWidth || getComputedStyle(image).position !== 'absolute') return;
  const wrapper = image.offsetParent;
  const page = wrapper?.offsetParent;
  if (!page || page === content || !content.contains(page) || wrapper.offsetWidth ||
      getComputedStyle(wrapper).position !== 'absolute') return;
  const { offsetWidth: width, offsetHeight: height } = page;
  if (!width || !height) return;

  // Keep percentage-based overlays anchored to the same responsive page.
  page.style.maxWidth = '100%';
  page.style.aspectRatio = width + ' / ' + height;
  page.style.height = 'auto';
  wrapper.style.width = '100%';
  image.style.width = '100%';
}

const renderShadowContent = () => {
  if (!host.value) return;
  if (!shadowRootRef) {
    shadowRootRef = host.value.attachShadow({ mode: 'open' });
  }

  const content = renderChapter(props.contentHtml, props.isTrustedObjectUrl);
  const bookStyleNodes = props.bookStyles.map(({ css, media }) => {
    const style = document.createElement('style');
    style.textContent = css;
    if (media) style.media = media;
    return style;
  });

  const defaultStyle = document.createElement('style');
  defaultStyle.textContent = chapterStyles;
  shadowRootRef.replaceChildren(defaultStyle, ...bookStyleNodes, content);
  fitCollapsedPage(content);
};

onMounted(renderShadowContent);

watch(
  () => [props.bookStyles, props.contentHtml],
  () => {
    renderShadowContent();
  }
);
</script>

<style scoped>
.chapter-content-host {
  display: block;
}
</style>
