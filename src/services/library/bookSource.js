import useCollections from "../../composables/useCollections.js";

export function sourceOf(book) {
  return book.source ?? (book.sourceUrl ? "online" : "local");
}

// Keep the first acquisition method when identical bytes are imported again.
// Each new interception is a fresh copy awaiting export.
export function importDetails(existing, url) {
  if (!url) return { source: existing ? sourceOf(existing) : "local" };
  const { origin, pathname } = new URL(url);
  return {
    source: existing ? sourceOf(existing) : "online",
    sourceUrl: origin + pathname,
    exportedAt: null,
  };
}

export function onlineCollectionFor(bookId, add = false) {
  const collections = useCollections();
  let online = collections.getCollections().find(c => c.name === "Online Books");
  if (add) {
    online ??= collections.createCollection("Online Books");
    collections.addBookToCollection(online.id, bookId);
    return online.id;
  }
  return online?.bookIds.includes(bookId) ? online.id : null;
}

export function remoteFilename(url) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop());
    if (/\.epub$/i.test(name)) return name;
  } catch {
    // Malformed escapes or opaque download URLs have no usable filename.
  }
  return "downloaded.epub";
}
