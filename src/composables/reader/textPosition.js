// Offsets count UTF-16 units across inline markup within one saved block.
// Only look for a character when saving or reflowing, never on scroll frames.
export function captureLine(block, viewportTop, viewportHeight) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let start = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const base = start;
    start += node.length;
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!rect.height || rect.bottom <= viewportTop) continue;

    // Find the first fully visible line even in a single long text node.
    let low = 0, high = node.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      range.setStart(node, mid);
      range.setEnd(node, mid + 1);
      if (range.getBoundingClientRect().top < viewportTop - 1) low = mid + 1;
      else high = mid;
    }
    while (low < node.length && /\s/.test(node.data[low])) low++;
    if (low === node.length) continue;
    range.setStart(node, low);
    range.setEnd(node, low + 1);
    const line = range.getBoundingClientRect();
    if (line.height && line.bottom <= viewportTop + viewportHeight) {
      return { textOffset: base + low, lineOffset: line.top - viewportTop };
    }
  }
}

export function restoreLine(block, { textOffset, lineOffset }) {
  if (!Number.isSafeInteger(textOffset) || textOffset < 0 || !Number.isFinite(lineOffset)) return;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (textOffset < node.length) {
      const range = document.createRange();
      range.setStart(node, textOffset);
      range.setEnd(node, textOffset + 1);
      if (range.getBoundingClientRect().height) return range;
      return;
    }
    textOffset -= node.length;
  }
}
