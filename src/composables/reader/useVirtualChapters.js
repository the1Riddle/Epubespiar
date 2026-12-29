import { nextTick, onBeforeUnmount, shallowReactive, watch } from "vue";
import { captureLine, restoreLine } from "./textPosition.js";

// Keep the article boxes in normal flow. Only their expensive shadow trees
// come and go. Box heights are CSS pixels, scroll coordinates are scaled.
export function useVirtualChapters(props, container, elements, updateHeight, report, viewportWidth) {
  const blockSelector = "p, li, h1, h2, h3, pre, figure";
  const mounted = shallowReactive(new Map());
  const heights = new Map();
  let windowIndices = new Set();
  let anchor = 0;
  let anchorTop = 0;
  let anchorScrollTop = 0;
  let passageAnchor = null;
  let observedHost = null;
  let direction = 1;
  let destination = null;
  let frame = 0;
  let stopped = false;
  let pinnedToEnd = false;
  let progress = 1;
  let lastReading = null;
  // A restore or passive reflow is not a new bookmark. Migrate legacy positions once.
  let moved = !!props.manager?.position && props.manager.position.version !== 2;

  function top(el) {
    const root = container.value;
    return el.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientTop;
  }

  function indexAt(y) {
    let lo = 0, hi = elements.size;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (top(elements.get(mid)) <= y) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  function rememberAnchor() {
    anchorScrollTop = container.value.scrollTop;
    anchorTop = top(elements.get(anchor));
  }

  // Map a viewport edge to the spine. Only the visible chapters need
  // measuring, so unseen chapters growing or shrinking cannot move progress.
  function location(index, y) {
    const { start, end } = props.chapters[index];
    const el = elements.get(index);
    const next = elements.get(index + 1);
    const startY = top(el);
    const span = next ? top(next) - startY : el.getBoundingClientRect().height;
    const fraction = Math.min(1, Math.max(0, (y - startY) / Math.max(1, span)));
    return start + fraction * (end - start);
  }

  function atEnd(root) {
    return root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop <= 1;
  }

  function percentage(first, last) {
    const root = container.value;
    if (root.scrollTop <= 0) return 1;
    if (atEnd(root)) return 100;
    const before = location(first, 0);
    const after = props.chapters.at(-1).end - location(last, root.clientHeight);
    // Exclude the viewport itself, just like scrollTop / maxScroll on one page.
    return Math.max(1, Math.min(99, Math.round(100 * before / (before + after))));
  }

  function observePassage(host = null, point = null) {
    passageAnchor = point;
    if (observedHost === host) return;
    if (observedHost) observer.unobserve(observedHost);
    observedHost = host;
    // The article's minimum height can mask changes to its contents.
    if (host) observer.observe(host);
  }

  function trackVisibleText(root, previousRange) {
    if (pinnedToEnd) return observePassage();
    if (passageAnchor) return;
    const host = elements.get(anchor).querySelector('.chapter-content-host');
    if (!host?.shadowRoot) return observePassage();

    // Hit-test the current line without scanning the chapter or changing
    // the user's selection. A block alone can contain both image and text.
    const shadow = host.shadowRoot;
    const viewport = root.getBoundingClientRect();
    const x = viewport.left + root.clientLeft + root.clientWidth / 2;
    // At a chapter heading keep the start pinned. Sample the last visible
    // line in case a first scroll passes a loading image before its event.
    const atStart = anchorTop >= -1;
    const y = viewport.top + root.clientTop + (atStart ? root.clientHeight - 12 : 12);
    const caret = document.caretPositionFromPoint?.(x, y, { shadowRoots: [shadow] });
    const node = caret?.offsetNode;
    if (node?.nodeType === Node.TEXT_NODE && node.length && shadow.contains(node)) {
      const range = previousRange || document.createRange();
      const start = Math.min(caret.offset, node.length - 1);
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      const rect = range.getBoundingClientRect();
      if (rect.height && rect.bottom > viewport.top && rect.top < viewport.bottom) {
        return observePassage(host, { node, range, atStart, offset: rect.top - viewport.top - root.clientTop });
      }
    }
    // Older engines may only return the shadow host for a caret hit.
    // Probe just inside the page too, in case the first hit is a margin.
    for (let i = 0; i < 3; i++) {
      const element = shadow.elementFromPoint(x, y + i * (atStart ? -24 : 24));
      if (element && shadow.contains(element) && element.closest(blockSelector)) {
        return observePassage(host, { node: element, atStart, offset: top(element) });
      }
    }
    observePassage();
  }

  function compensate(resized = false) {
    const root = container.value;
    if (!root || stopped || destination || !elements.has(anchor)) return;
    const movement = root.scrollTop - anchorScrollTop;
    if (passageAnchor && !passageAnchor.node.isConnected) observePassage();
    const point = passageAnchor;
    if (movement) pinnedToEnd = false;
    if (pinnedToEnd) {
      root.scrollTop = root.scrollHeight;
    } else {
      // Remove the user's own movement from the measured layout change.
      const shift = point && (!point.atStart || movement >= root.clientHeight - 12)
        ? top(point.range || point.node) - point.offset + movement
        : top(elements.get(anchor)) - anchorTop + movement;
      if (movement && Math.abs(shift) > 0.5) {
        // Keep a scroll within this chapter relative to its moving text.
        // A jump outside it or to a chapter boundary has its own destination.
        const offset = movement - anchorTop;
        if (offset < 0 || offset >= elements.get(anchor).getBoundingClientRect().height ||
            atEnd(root) || Math.abs(top(elements.get(indexAt(1)))) <= 1) return;
      }
      if (Math.abs(shift) > 0.5) root.scrollTop += shift;
      else if (!resized || movement) return;
    }
    rememberAnchor();
    // A neighbor can mount and an image can grow before the same scroll
    // frame. Retarget immediately after correcting the first change.
    // At a stationary heading only refresh the line before paint.
    if (movement || (resized && anchorTop >= -1 && (!point || point.atStart))) {
      passageAnchor = null;
      trackVisibleText(root, point?.range);
    }
  }

  function resize(beforePaint = false) {
    if (!container.value || stopped) return;
    updateHeight();
    nextTick(() => compensate(beforePaint));
    scroll();
  }

  // Mounting a neighbor can also call resize between frames. Only the
  // observer supplies a new visual reference at a chapter heading.
  const observer = new ResizeObserver(() => resize(true));

  function setChapterRef(index, el) {
    const old = elements.get(index);
    if (el === old) return;
    if (old) observer.unobserve(old);
    if (el) {
      elements.set(index, el);
      observer.observe(el, { box: 'border-box' });
    } else elements.delete(index);
  }

  function protectedChapter(index) {
    const el = elements.get(index);
    if (!el) return false;
    const shadow = el.querySelector('.chapter-content-host')?.shadowRoot;
    const selection = shadow?.getSelection?.() || document.getSelection();
    return el.matches(':focus-within') || (!!shadow && !selection?.isCollapsed &&
      (shadow.contains(selection?.anchorNode) || selection?.containsNode(el, true)));
  }

  function publish(index, chapter) {
    if (stopped) return;
    if (windowIndices.has(index)) {
      mounted.set(index, chapter);
      // A zoom or save can read the new layout before ResizeObserver runs.
      // Settle an incoming neighbor above the reader as soon as Vue mounts it.
      // Full-book rendering still batches its measurements in the observer.
      nextTick(index < anchor && !destination && !props.fullBook ? resize : scroll);
    }
    if (destination?.index === index) finishJump(destination);
  }

  function refresh(first, last) {
    const count = props.chapters.length;
    const order = [];
    for (let i = first; i <= last; i++) order.push(i);
    const ahead = direction > 0 ? last : first;
    const behind = direction > 0 ? first : last;
    order.push(ahead + direction, behind - direction, ahead + 2 * direction);
    const visible = new Set(order.filter(i => i >= 0 && i < count));
    for (const i of mounted.keys()) {
      if (!visible.has(i) && protectedChapter(i)) visible.add(i);
    }
    if (props.fullBook) for (let i = 0; i < count; i++) visible.add(i);
    windowIndices = visible;
    const wanted = new Set(visible);
    for (const i of [ahead + 3 * direction, behind - 2 * direction]) {
      if (i >= 0 && i < count) wanted.add(i);
    }
    for (const i of mounted.keys()) {
      if (visible.has(i)) continue;
      heights.set(i, elements.get(i).offsetHeight);
      mounted.delete(i);
    }
    for (const i of visible) {
      const chapter = props.manager.get(i);
      if (chapter) mounted.set(i, chapter);
    }
    props.manager.request(wanted, publish, visible);
  }

  let previous = '';
  function scroll() {
    if (frame || destination) return;
    frame = requestAnimationFrame(async () => {
      // Commit the new scroll range before compensation near the end of the book.
      updateHeight();
      await nextTick();
      frame = 0;
      const root = container.value;
      if (stopped || !root || !elements.size || destination) return;
      // Reuse the previous line's range when scrolling within a chapter.
      const previousRange = passageAnchor?.range;
      compensate();
      // A fractional chapter top can round down to a whole scroll pixel.
      const first = indexAt(1);
      const last = indexAt(root.clientHeight);
      if (root.scrollTop !== anchorScrollTop) moved = true;
      if (first !== anchor || root.scrollTop !== anchorScrollTop) passageAnchor = null;
      if (first !== anchor) direction = first > anchor ? 1 : -1;
      anchor = first;
      rememberAnchor();
      pinnedToEnd = atEnd(root);
      trackVisibleText(root, previousRange);
      const key = [first, last, props.fullBook].join('/');
      if (previous !== key) refresh(first, last);
      previous = key;
      // A placeholder has no reliable within-chapter position.
      if (!mounted.has(first) || !mounted.has(last)) return;
      const offset = -anchorTop;
      const next = percentage(first, last);
      // A late image can enlarge the current chapter itself. Do not show
      // a backward step unless the reader actually moved back.
      const forward = lastReading?.index === first && offset >= lastReading.offset;
      progress = forward && progress < 100 ? Math.max(progress, next) : next;
      lastReading = { index: first, offset };
      report(indexAt(80), progress, moved);
      moved = false;
    });
  }

  function position() {
    const root = container.value;
    if (!root || !elements.size || destination) return;
    // Rotation can shorten the viewport before the new width is applied.
    const unchanged = root.scrollTop === anchorScrollTop;
    const end = atEnd(root) || (pinnedToEnd && unchanged);
    const index = indexAt(1);
    const el = elements.get(index);
    const shadow = el.querySelector('.chapter-content-host')?.shadowRoot;
    if (!shadow) return;
    const blocks = shadow.querySelectorAll(blockSelector);
    const viewportTop = root.getBoundingClientRect().top + root.clientTop;
    // Keep v2 block indexes stable. A distant footer is not a usable text
    // anchor for a chapter made of divs. Fall back to its chapter fraction.
    let block = Array.prototype.findIndex.call(blocks, node => {
      const rect = node.getBoundingClientRect();
      return rect.bottom > viewportTop && rect.top < viewportTop + root.clientHeight;
    });
    const passage = blocks[block];
    let blockOffset = passage ? top(passage) : 0;
    // Keep the original character across successive reflows. The new line
    // may start a few words earlier, which would otherwise accumulate drift.
    let line;
    if (unchanged && passageAnchor?.range && passageAnchor.node === passage) {
      line = { textOffset: passageAnchor.textOffset, lineOffset: passageAnchor.offset };
    } else if (blockOffset < -1 && !end) {
      line = captureLine(passage, viewportTop, root.clientHeight);
      // If only a clipped last line remains, the paragraph's start can be
      // screens away. Anchor the next visible block at its current offset.
      if (!line && blocks[block + 1]) {
        const nextTop = top(blocks[block + 1]);
        if (nextTop >= 0 && nextTop < root.clientHeight) {
          block++;
          blockOffset = nextTop;
        }
      }
    }
    return {
      version: 2,
      scrollPercentage: end ? 100 : Math.min(99, progress),
      block,
      blockOffset,
      ...line,
      chapterHref: props.chapters[index].href,
      chapterIndex: index,
      chapterProgress: Math.max(0, -top(el) / Math.max(1, el.getBoundingClientRect().height)),
    };
  }

  async function finishJump(target) {
    await nextTick();
    if (destination !== target || stopped) return;
    updateHeight();
    await nextTick();
    if (destination !== target || stopped) return;
    const el = elements.get(target.index);
    const shadow = el.querySelector('.chapter-content-host')?.shadowRoot;
    const block = target.saved?.block;
    const passage = block >= 0 && target.saved.blockOffset < container.value.clientHeight &&
      shadow?.querySelectorAll(blockSelector)[block];
    const node = target.fragment && (shadow?.getElementById(target.fragment) ||
      shadow?.querySelector('[name="' + CSS.escape(target.fragment) + '"]'));
    const point = node || passage;
    const range = !node && passage && restoreLine(passage, target.saved);
    const pointOffset = node ? 0 : range ? target.saved.lineOffset : target.saved?.blockOffset;
    const offset = point ? top(range || point) - pointOffset
      : top(el) + (target.saved?.chapterProgress || 0) * el.getBoundingClientRect().height;
    const root = container.value;
    if (target.saved?.scrollPercentage === 100) {
      root.scrollTop = root.scrollHeight;
      pinnedToEnd = true;
    } else if (target.saved?.legacy) {
      // Legacy percentages exclude the visible viewport. With a virtual spine,
      // estimated heights can drift, so stay within the recorded chapter.
      const ratio = target.saved.scrollPercentage / 100;
      if (props.chapters.length === 1) {
        root.scrollTop = ratio * (root.scrollHeight - root.clientHeight);
      } else {
        root.scrollTop += Math.max(top(el), offset - ratio * root.clientHeight);
      }
    } else {
      root.scrollTop += offset;
    }
    rememberAnchor();
    if (point) {
      observePassage(shadow.host, {
        node: point, range, offset: pointOffset, textOffset: target.saved?.textOffset,
      });
    }
    if (!target.saved) moved = true;
    destination = null;
    previous = '';
    scroll();
  }

  function scrollToChapter(index, fragment = null, saved = null) {
    if (!elements.has(index)) return;
    observePassage();
    pinnedToEnd = false;
    lastReading = null;
    destination = { index, fragment, saved };
    anchor = index;
    container.value.scrollTop += top(elements.get(index));
    refresh(index, index);
    if (mounted.has(index)) finishJump(destination);
  }

  watch(container, async root => {
    if (!root) return;
    await nextTick();
    if (root !== container.value || !elements.size) return;
    const saved = props.manager.position;
    const index = props.chapters.findIndex(c => c.href === saved?.chapterHref);
    if (index >= 0 && saved.version === 2) return scrollToChapter(index, null, saved);
    if (!saved || (index < 0 && !saved.scrollPercentage)) return scroll();
    // Older bookmarks carry a chapter and a percentage, but no block offset.
    const target = props.chapters.at(-1).end * (saved.scrollPercentage || 0) / 100;
    const chapter = props.chapters[index] || props.chapters.find(c => c.end >= target);
    if (!chapter) return scroll();
    const fraction = (target - chapter.start) / (chapter.end - chapter.start);
    scrollToChapter(chapter.index, null, {
      legacy: true,
      scrollPercentage: saved.scrollPercentage || 0,
      chapterProgress: fraction >= 0 && fraction < 1 ? fraction : 0,
    });
  }, { flush: 'post' });

  watch(() => props.fullBook, scroll);
  watch([
    viewportWidth, () => props.zoomLevel, () => props.fontSize,
    () => props.fontFamily, () => props.fontWeight,
  ], async (_, [oldWidth]) => {
    if (!oldWidth || destination || !container.value?.scrollTop) return;
    const saved = position();
    if (!saved) return;
    await nextTick();
    if (container.value && !destination) scrollToChapter(saved.chapterIndex, null, saved);
  });

  onBeforeUnmount(() => {
    stopped = true;
    cancelAnimationFrame(frame);
    observePassage();
    observer.disconnect();
  });

  function placeholder(index) {
    if (mounted.has(index)) return;
    const height = heights.get(index);
    return { height: height ? height + 'px' : 'var(--chapter-page-height)' };
  }

  return { mounted, placeholder, setChapterRef, scrollToChapter, position, handleScroll: scroll };
}
