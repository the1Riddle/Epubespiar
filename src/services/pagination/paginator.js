import { contentRuns } from '../reading/contentLocation.js';

// A fixed-size comic or cover wrapper can exceed the column even if the
// embedded image fits. Keep the original sanitized link and SVG subtree.
export function prepareArtwork(root) {
  const graphics = root.querySelectorAll('img, svg');
  if (graphics.length !== 1 || root.querySelector('table, math, audio, video')) return;
  const graphic = graphics[0];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.data.trim() && !graphic.contains(node)) return;
  }
  if (graphic.localName === 'svg' && !graphic.hasAttribute('viewBox')) {
    const w = parseFloat(graphic.getAttribute('width'));
    const h = parseFloat(graphic.getAttribute('height'));
    if (w > 0 && h > 0) graphic.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  }
  root.classList.add('reader-artwork');
  for (let parent = graphic.parentElement; parent !== root; parent = parent.parentElement) {
    parent.classList.add('reader-artwork-wrapper');
  }
}

// The browser fragments the live, sanitized chapter. Consecutive columns
// are one pitch apart, including the two facing page margins.
export function measureChapter(root, pitch) {
  const left = root.getBoundingClientRect().left;
  const count = Math.max(1, Math.round((root.scrollWidth + pitch - root.clientWidth) / pitch));
  const column = rect => Math.max(0, Math.min(count - 1, Math.floor((rect.left - left + 1) / pitch)));
  const range = document.createRange();

  function at(node, i) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    return column(range.getBoundingClientRect());
  }

  // A link may land halfway down a column. Save the destination itself
  // so a narrower layout or a return to scrolling keeps it in view.
  function fragmentLocation(fragment) {
    const tree = root.getRootNode();
    const anchor = tree.getElementById(fragment) || tree.querySelector('[name="' + CSS.escape(fragment) + '"]');
    if (!anchor || !root.contains(anchor)) return;
    for (const { node, start } of contentRuns(root)) {
      // Empty named anchors point to the following passage.
      if (node !== anchor && !(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      range.selectNode(node);
      const rect = range.getClientRects()[0];
      if (rect?.height) return { page: column(rect), contentOffset: start };
    }
    const rect = anchor.getClientRects()[0];
    if (rect) return { page: column(rect) };
  }

  function locate({ contentOffset, chapterProgress }) {
    if (contentOffset > 0) {
      for (const { node, start, length } of contentRuns(root)) {
        if (contentOffset >= start + length) continue;
        if (node.nodeType === Node.ELEMENT_NODE) return column(node.getBoundingClientRect());
        let skip = contentOffset - start;
        for (let i = 0; i < node.length; i++) {
          if (!/\s/.test(node.data[i]) && skip-- === 0) return at(node, i);
        }
      }
    }
    return Math.min(count - 1, Math.floor((chapterProgress || 0) * count));
  }

  function offset(page) {
    if (!page) return 0;
    for (const { node, start } of contentRuns(root)) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (column(node.getBoundingClientRect()) >= page) return start;
        continue;
      }
      range.selectNodeContents(node);
      if (range.getBoundingClientRect().right < left + pitch * page) continue;
      // Binary search only the run that crosses the requested page break.
      let low = 0, high = node.length - 1;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (at(node, mid) < page) low = mid + 1;
        else high = mid;
      }
      return start + node.data.slice(0, low).replace(/\s/g, '').length;
    }
  }
  return { count, locate, offset, fragmentLocation };
}

// When entering a chapter backwards we need its final column immediately.
// Learn intrinsic sizes from the already validated, local sources one at a
// time. Keep the live images lazy and let the browser decode them on demand.
export async function sizeIllustrations(root, sizes) {
  if (root.classList.contains('reader-artwork')) return;
  for (const img of root.querySelectorAll('img[src]')) {
    if (!root.isConnected) return;
    if (img.hasAttribute('width') && img.hasAttribute('height')) continue;
    const src = img.getAttribute('src');
    if (!sizes.has(src)) {
      let probe = img;
      if (!img.naturalWidth) {
        probe = new Image();
        await new Promise(resolve => {
          probe.onload = probe.onerror = resolve;
          probe.src = src;
        });
      }
      sizes.set(src, [probe.naturalWidth, probe.naturalHeight]);
    }
    const [width, height] = sizes.get(src);
    if (!root.isConnected || !width || !height || img.naturalWidth) continue;
    // A publisher may set just the height of an inline icon or just the
    // width of a chart. Leave that dimension alone and supply its ratio.
    if (!img.width && !img.height && !img.hasAttribute('width')) img.width = width;
    if (!img.style.aspectRatio) img.style.aspectRatio = 'auto ' + width + ' / ' + height;
  }
}
