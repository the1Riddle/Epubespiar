import useBookStorage from "../../composables/useBookStorage.js";
import useCollections from "../../composables/useCollections.js";

const positionKey = "readerReadingPositions";
const localKey = "local_" + positionKey;
const books = useBookStorage();

export function legacyPositionKey(metadata) {
  const identifier = String(metadata?.identifier || "").trim();
  if (identifier) return `id:${identifier}`;
  const title = String(metadata?.title || "untitled").trim().toLowerCase();
  const creator = String(metadata?.creator || "unknown").trim().toLowerCase();
  return `meta:${title}::${creator}`;
}

export async function readPositions() {
  const storage = globalThis.chrome?.storage?.local;
  if (storage) return (await storage.get(positionKey))[positionKey] || {};
  return JSON.parse(localStorage.getItem(localKey) || "{}");
}

async function writePositions(positions) {
  const storage = globalThis.chrome?.storage?.local;
  if (Object.keys(positions).length) {
    if (storage) await storage.set({ [positionKey]: positions });
    else localStorage.setItem(localKey, JSON.stringify(positions));
  } else if (storage) await storage.remove(positionKey);
  else localStorage.removeItem(localKey);
  if (!storage) window.dispatchEvent(new Event("epub-position-changed"));
}

// Only the last uncommitted bookmark needs a synchronous fallback on pagehide.
const pendingKey = id => "epub-pending:" + id;
function readCheckpoint(id) {
  try { return JSON.parse(localStorage.getItem(pendingKey(id))); } catch { return null; }
}

// Include interrupted writes even before the user reopens that book.
export async function shelfPositions() {
  const positions = await readPositions();
  const prefix = pendingKey("");
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    const pending = readCheckpoint(id);
    if (pending?.timestamp > (positions[id]?.timestamp ?? 0)) positions[id] = pending;
  }
  return positions;
}

export function checkpoint(id, position) {
  try {
    if (!(readCheckpoint(id)?.timestamp > position.timestamp))
      localStorage.setItem(pendingKey(id), JSON.stringify(position));
  } catch { /* The regular save still runs when local storage is full. */ }
}

export async function getPosition(bookId, metadata) {
  // A close can still be saving when another tab reopens the same book.
  // Wait for earlier writes, but let unrelated readers run together.
  const locks = globalThis.navigator?.locks;
  const positions = locks
    ? await locks.request(positionKey, { mode: 'shared' }, readPositions)
    : await readPositions();
  const saved = positions[bookId] ?? positions[legacyPositionKey(metadata)];
  const pending = readCheckpoint(bookId);
  if (pending && pending.timestamp > (saved?.timestamp ?? 0)) {
    // Replay a write interrupted by reload. Keep the checkpoint on failure.
    savePosition(bookId, pending).catch(() => {});
    return pending;
  }
  return saved;
}

export function savePosition(bookId, position) {
  // Serialize updates across reader tabs because all positions share one storage key.
  return navigator.locks.request(positionKey, async () => {
    if (!await books.hasBook(bookId)) return;
    const positions = await readPositions();
    if (!(positions[bookId]?.timestamp > position.timestamp)) {
      positions[bookId] = position;
      await writePositions(positions);
    }
    if (readCheckpoint(bookId)?.timestamp <= position.timestamp)
      localStorage.removeItem(pendingKey(bookId));
  });
}

export function removeLibraryBook(book) {
  return navigator.locks.request(positionKey, async () => {
    const positions = await readPositions();
    const legacy = legacyPositionKey(book.metadata);
    if (legacy in positions) {
      const others = await books.getAllBooks();
      if (!others.some(other => other.id !== book.id && legacyPositionKey(other.metadata) === legacy)) {
        delete positions[legacy];
      }
    }
    delete positions[book.id];
    localStorage.removeItem(pendingKey(book.id));
    await writePositions(positions);
    useCollections().removeBookFromAllCollections(book.id);
    // Delete the visible record last so a failed cleanup can be retried.
    await books.deleteBook(book.id);
  });
}
