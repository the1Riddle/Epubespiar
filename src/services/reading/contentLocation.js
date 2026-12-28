// Count non-whitespace UTF-16 units, independent of inline markup and page
// boundaries. A media element occupies one unit, including its descendants.
const media = 'img,svg,video,audio,math,hr';

export function* contentRuns(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (node.matches('style,script,template,.epub-styles')) return NodeFilter.FILTER_REJECT;
      return node.matches(media) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  let start = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(media)) continue;
    const length = node.nodeType === Node.TEXT_NODE ? node.data.replace(/\s/g, '').length : 1;
    if (!length) continue;
    yield { node, start, length };
    start += length;
  }
}

// Called on position capture, never from the scroll frame or for unloaded chapters.
export function captureLocation(root, viewportTop) {
  const range = document.createRange();
  for (const { node, start } of contentRuns(root)) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const rect = node.getBoundingClientRect();
      if (rect.height && rect.bottom > viewportTop) {
        return { contentOffset: start, mediaFraction: Math.max(0, (viewportTop - rect.top) / rect.height) };
      }
      continue;
    }
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!rect.height || rect.bottom <= viewportTop) continue;
    // Find the first visible line even within a single very long paragraph.
    let low = 0, high = node.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      range.setEnd(node, mid + 1);
      if (range.getBoundingClientRect().bottom > viewportTop) high = mid;
      else low = mid + 1;
    }
    return { contentOffset: start + node.data.slice(0, low).replace(/\s/g, '').length };
  }
  return {};
}

// Retain one live range until scrolling resumes. An illustration that
// loads above it can move the text after the first layout pass.
export function locationPoint(root, { contentOffset, mediaFraction = 0 }) {
  if (!Number.isSafeInteger(contentOffset) || contentOffset < 0) return;
  for (const { node, start, length } of contentRuns(root)) {
    if (contentOffset >= start + length) continue;
    if (node.nodeType === Node.ELEMENT_NODE) {
      return {
        node,
        top() {
          const rect = node.getBoundingClientRect();
          return rect.top + rect.height * Math.min(1, Math.max(0, mediaFraction));
        },
      };
    }
    let remaining = contentOffset - start;
    for (let i = 0; i < node.length; i++) {
      if (/\s/.test(node.data[i]) || remaining-- > 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      if (range.getBoundingClientRect().height) {
        return { node, top: () => range.getBoundingClientRect().top };
      }
      return;
    }
  }
}
