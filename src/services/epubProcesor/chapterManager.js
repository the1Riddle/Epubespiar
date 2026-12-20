import { createResourceCache } from "./resourceCache.js";

// Replace the pending queue on every window change. A fast scrollbar drag
// should never enqueue a book's worth of work ahead of the destination.
export function createChapterManager(read, preloadBudget = 32 * 1024 * 1024) {
  const resources = createResourceCache();
  const ready = new Map();
  const running = new Set();
  let wanted = new Set();
  let queue = [];
  let visible = new Set();
  let notify = () => {};
  let closed = false;

  async function process(index) {
    running.add(index);
    let result;
    try {
      result = await read(index, (path, extract) => resources.acquire(index, path, extract));
    } catch (error) {
      result = { error };
      resources.release(index);
    }
    running.delete(index);
    // The budget applies only to speculative work, never to readable content.
    if (resources.bytes > preloadBudget) {
      for (const i of ready.keys()) {
        if (visible.has(i)) continue;
        ready.delete(i);
        resources.release(i);
      }
    }
    if (!closed && wanted.has(index) && (visible.has(index) || resources.bytes <= preloadBudget)) {
      ready.set(index, result);
      notify(index, result);
    } else {
      resources.release(index);
    }
    pump();
  }

  function pump() {
    while (!closed && running.size < 2 && queue.length) {
      const i = queue.shift();
      if (visible.has(i) || resources.bytes <= preloadBudget) process(i);
    }
  }

  function request(indices, publish, mounted = indices) {
    if (closed) return;
    notify = publish;
    wanted = new Set(indices);
    visible = new Set(mounted);
    for (const index of ready.keys()) {
      if (wanted.has(index)) continue;
      ready.delete(index);
      resources.release(index);
    }
    queue = [...wanted].filter(i => !running.has(i) && !ready.has(i));
    pump();
  }

  function retry(index) {
    if (!ready.get(index)?.error) return;
    ready.delete(index);
    queue.unshift(index);
    pump();
  }

  function dispose() {
    closed = true;
    notify = () => {};
    ready.clear();
    resources.dispose();
  }

  return { request, retry, dispose, get: index => ready.get(index), isTrusted: resources.isTrusted };
}
