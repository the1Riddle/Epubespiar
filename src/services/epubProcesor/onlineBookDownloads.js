import useBookStorage from "../../composables/useBookStorage.js";
import useCollections from "../../composables/useCollections.js";

const prefix = "epub_pending_download:";
const keyFor = id => prefix + id;

export function trackOnlineBookDownload(id, bookId, collectionId) {
  localStorage.setItem(keyFor(id), JSON.stringify({ bookId, collectionId }));
}

export async function settleOnlineBookDownload(id, state, storage = useBookStorage()) {
  if (state === "in_progress") return;
  const key = keyFor(id);
  const pending = localStorage.getItem(key);
  if (!pending) return;
  if (state === "complete") {
    const { bookId, collectionId } = JSON.parse(pending);
    try {
      await storage.updateBook(bookId, { exportedAt: Date.now() });
    } catch (error) {
      // Keep the pending record for reconciliation on the next reader launch.
      if (await storage.hasBook(bookId)) throw error;
    }
    useCollections().removeBookFromCollection(collectionId, bookId);
  }
  localStorage.removeItem(key);
}

export function observeOnlineBookDownloads(downloads, storage = useBookStorage()) {
  if (!downloads) return () => {};
  const settle = (id, state) => settleOnlineBookDownload(id, state, storage)
    .catch(error => console.warn("Could not record EPUB export", error));
  const changed = delta => {
    if (delta.state) settle(delta.id, delta.state.current);
  };
  const erased = id => settle(id, "erased");
  downloads.onChanged.addListener(changed);
  downloads.onErased.addListener(erased);

  // Reconcile downloads that finished while every reader tab was closed.
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    const id = Number(key.slice(prefix.length));
    downloads.search({ id }).then(([item]) => {
      settle(id, item?.state ?? "erased");
    }).catch(error => console.warn("Could not check EPUB download", error));
  }
  return () => {
    downloads.onChanged.removeListener(changed);
    downloads.onErased.removeListener(erased);
  };
}
