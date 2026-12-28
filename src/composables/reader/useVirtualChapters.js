import { nextTick, onBeforeUnmount, shallowReactive, watch } from "vue";
import { captureLocation, locationPoint } from "../../services/reading/contentLocation.js";

// Keep the article boxes in normal flow. Only their expensive shadow trees
// come and go. Box heights are CSS pixels, scroll coordinates are scaled.
export function useVirtualChapters(props, container, elements, updateHeight, report) {
  const blockSelector = "p, li, h1, h2, h3, pre, figure";
  const mounted = shallowReactive(new Map());
  const heights = new Map();
  let windowIndices = new Set();
  let anchor = 0;
  let anchorTop = 0;
  let passageAnchor = null;
  let direction = 1;
  let destination = null;
  let frame = 0;
  let stopped = false;
  let endScrollTop = null;
  let progress = 1;
  let lastReading = null;
  // A line can wrap differently in each mode. Keep its logical position until
  // the user scrolls, even if the viewport clamps at a chapter or book edge.
  let restored = null;
  const layoutKey = () => [container.value.clientWidth, props.zoomLevel, props.fontSize,
    props.fontFamily, props.fontWeight].join('|');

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

  // A scroll frame can run before ResizeObserver delivers a new height.
  // Reconcile the previous chapter's document coordinate before hit testing,
  // so expanding a preceding article cannot become a navigation event.
  function documentTop(index) {
    return top(elements.get(index)) + container.value.scrollTop;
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

  function releasePassage() {
    if (!passageAnchor) return;
    observer.unobserve(passageAnchor.host);
    passageAnchor = null;
  }

  function compensate() {
    const root = container.value;
    if (!root || stopped || destination || !elements.has(anchor)) return;
    // Keep an explicit jump to the bottom pinned as the final pages load.
    // A real scroll away from the end immediately releases it.
    if (endScrollTop !== null && root.scrollTop === endScrollTop) {
      root.scrollTop = root.scrollHeight;
      endScrollTop = root.scrollTop;
      anchorTop = documentTop(anchor);
      return;
    }
    endScrollTop = null;
    // A lazy image can move text without moving the article. Keep the
    // destination at its saved viewport offset until the user scrolls.
    if (passageAnchor) {
      const { node, offset, scrollTop } = passageAnchor;
      if (node.isConnected && root.scrollTop === scrollTop) {
        const shift = passageAnchor.point
          ? passageAnchor.point.top() - root.getBoundingClientRect().top - root.clientTop
          : top(node) - offset;
        if (Math.abs(shift) > 0.5) root.scrollTop += shift;
        passageAnchor.scrollTop = root.scrollTop;
        if (restored) restored.top = root.scrollTop;
        anchorTop = documentTop(anchor);
        return;
      }
      releasePassage();
    }
    // A jump to the start supersedes the old chapter's resize delta. The
    // ResizeObserver can run before the scroll frame selects chapter zero.
    if (root.scrollTop === 0 && anchor > 0) {
      anchor = 0;
      anchorTop = documentTop(0);
      return;
    }
    const next = documentTop(anchor);
    const delta = next - anchorTop;
    if (Math.abs(delta) < 0.5) return;
    anchorTop = next;
    root.scrollTop += delta;
  }

  const observer = new ResizeObserver(() => {
    if (!container.value || stopped) return;
    updateHeight();
    nextTick(compensate);
    scroll();
  });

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
      nextTick(scroll);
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
      compensate();
      if (restored && Math.abs(root.scrollTop - restored.top) > 1) restored = null;
      const first = indexAt(0);
      const last = indexAt(root.clientHeight);
      if (first !== anchor) direction = first > anchor ? 1 : -1;
      anchor = first;
      anchorTop = documentTop(first);
      endScrollTop = atEnd(root) ? root.scrollTop : null;
      const key = [first, last, props.fullBook].join('/');
      if (previous !== key) refresh(first, last);
      previous = key;
      // A placeholder has no reliable within-chapter position.
      if (!mounted.has(first) || !mounted.has(last)) return;
      const offset = root.scrollTop - anchorTop;
      const next = percentage(first, last);
      // A late image can enlarge the current chapter itself. Do not show
      // a backward step unless the reader actually moved back.
      const forward = lastReading?.index === first && offset >= lastReading.offset;
      progress = forward && progress < 100 ? Math.max(progress, next) : next;
      if (restored?.location.scrollPercentage) progress = restored.location.scrollPercentage;
      lastReading = { index: first, offset };
      report(indexAt(80), progress);
    });
  }

  function position(forReflow = false) {
    if (!container.value || !elements.size) return;
    if (restored && Math.abs(container.value.scrollTop - restored.top) <= 1) {
      return restored.location;
    }
    const index = indexAt(0);
    const el = elements.get(index);
    const shadow = el.querySelector('.chapter-content-host')?.shadowRoot;
    const content = shadow?.querySelector('.chapter-content');
    if (!content || destination) return;
    const root = container.value;
    const viewportTop = root.getBoundingClientRect().top;
    const blocks = shadow.querySelectorAll(blockSelector);
    const block = Array.prototype.findIndex.call(blocks, node =>
      node.getBoundingClientRect().bottom > viewportTop);
    const blockOffset = block >= 0 ? top(blocks[block]) : 0;
    // After wrapping changes, a pixel offset deep inside a paragraph can
    // point to a different line. Keep exact block jumps and the book end.
    const insideBlock = forReflow && blockOffset < -1 && !atEnd(root);
    const point = !forReflow || insideBlock ? captureLocation(content, viewportTop + root.clientTop) : {};
    return {
      version: 3,
      readingMode: 'continuous',
      layoutKey: layoutKey(),
      ...point,
      scrollPercentage: atEnd(container.value) ? 100 : Math.min(99, progress),
      ...(insideBlock && point.contentOffset != null ? { logical: true, block: -1 } : { block, blockOffset }),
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
    // Existing block anchors keep exact pixel alignment through late image loads.
    const saved = target.saved;
    const sameLayout = !saved?.layoutKey || saved.layoutKey === layoutKey();
    const block = sameLayout && (saved?.readingMode !== 'paged' || saved.layoutKey)
      ? saved?.block : undefined;
    const passage = block >= 0 && shadow?.querySelectorAll(blockSelector)[block];
    const node = target.fragment && (shadow?.getElementById(target.fragment) ||
      shadow?.querySelector('[name="' + CSS.escape(target.fragment) + '"]'));
    let offset = top(el) + (target.saved?.chapterProgress || 0) * el.getBoundingClientRect().height;
    let logicalPoint;
    if (passage) offset = top(passage) - target.saved.blockOffset;
    else if (target.saved?.version === 3 &&
             (!sameLayout || target.saved.readingMode === 'paged' || target.saved.chapterProgress == null || target.saved.logical)) {
      const content = shadow?.querySelector('.chapter-content');
      logicalPoint = content && locationPoint(content, saved);
      if (logicalPoint) offset = logicalPoint.top() - container.value.getBoundingClientRect().top - container.value.clientTop;
    }
    if (node) offset = top(node);
    anchorTop = documentTop(target.index);
    const root = container.value;
    if (saved?.scrollPercentage === 100 && !saved.logical && saved.readingMode !== 'paged') {
      root.scrollTop = root.scrollHeight;
      endScrollTop = root.scrollTop;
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
    if (saved?.version === 3 && Number.isInteger(saved.contentOffset) &&
        (saved.readingMode === 'paged' || saved.logical || !sameLayout)) {
      restored = {
        top: root.scrollTop,
        location: { ...saved, readingMode: 'continuous', logical: !passage,
          block: passage ? block : -1, layoutKey: layoutKey() },
      };
    }
    const point = node || passage || logicalPoint?.node;
    if (point) {
      // The article's minimum height can mask changes to its contents.
      const host = shadow.host;
      passageAnchor = {
        node: point, point: logicalPoint, host, scrollTop: root.scrollTop,
        offset: node ? 0 : target.saved.blockOffset,
      };
      observer.observe(host);
    }
    destination = null;
    previous = '';
    scroll();
  }

  function scrollToChapter(index, fragment = null, saved = null) {
    if (!elements.has(index)) return;
    releasePassage();
    endScrollTop = null;
    lastReading = null;
    restored = null;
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
    if (index >= 0 && (saved.version === 2 || saved.version === 3)) return scrollToChapter(index, null, saved);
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
  watch(() => [props.zoomLevel, props.fontSize, props.fontFamily, props.fontWeight], async () => {
    const saved = position(true);
    if (!saved || destination) return;
    await nextTick();
    if (container.value) scrollToChapter(saved.chapterIndex, null, saved);
  });

  onBeforeUnmount(() => {
    stopped = true;
    cancelAnimationFrame(frame);
    releasePassage();
    observer.disconnect();
  });

  function placeholder(index) {
    if (mounted.has(index)) return;
    const height = heights.get(index);
    return { height: height ? height + 'px' : 'var(--chapter-page-height)' };
  }

  return { mounted, placeholder, setChapterRef, scrollToChapter, position, handleScroll: scroll };
}
