import test from "node:test";
import assert from "node:assert/strict";
import { importDetails, sourceOf, remoteFilename, onlineCollectionFor } from "../src/services/library/bookSource.js";
import { COLLECTIONS_KEY } from "../src/composables/useCollections.js";
import {
  observeOnlineBookDownloads, settleOnlineBookDownload, trackOnlineBookDownload
} from "../src/services/epubProcesor/onlineBookDownloads.js";

test("only a confirmed completed export removes its captured collection membership", async t => {
  class Storage {
    getItem(key) { return this[key] ?? null; }
    setItem(key, value) { this[key] = value; }
    removeItem(key) { delete this[key]; }
  }
  const storage = new Storage();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
  const collections = [
    { id: "online", name: "Online Books", bookIds: ["book", "other"] },
    { id: "favorites", bookIds: ["book"] }
  ];
  storage.setItem(COLLECTIONS_KEY, JSON.stringify(collections));
  for (const state of ["interrupted", "erased"]) {
    trackOnlineBookDownload(10, "book", "online");
    await settleOnlineBookDownload(10, state);
    assert.deepEqual(JSON.parse(storage.getItem(COLLECTIONS_KEY)), collections);
  }
  assert.equal(onlineCollectionFor("book"), "online");
  trackOnlineBookDownload(11, "book", "online");
  await settleOnlineBookDownload(11, "in_progress");
  await settleOnlineBookDownload(12, "complete");
  assert.deepEqual(JSON.parse(storage.getItem(COLLECTIONS_KEY)), collections);

  // The original reader went away; the new reader can consult browser history.
  const event = { addListener() {}, removeListener() {} };
  const updates = [];
  const stop = observeOnlineBookDownloads({
    onChanged: event, onErased: event,
    search: async ({ id }) => { assert.equal(id, 11); return [{ state: "complete" }]; }
  }, { updateBook: async (...args) => updates.push(args) });
  await new Promise(resolve => setImmediate(resolve));
  stop();
  assert.equal(onlineCollectionFor("book"), null);
  assert.equal(updates[0][0], "book");
  assert.ok(updates[0][1].exportedAt > 0);
  assert.deepEqual(JSON.parse(storage.getItem(COLLECTIONS_KEY)), [
    { id: "online", name: "Online Books", bookIds: ["other"] }, collections[1]
  ]);
  assert.deepEqual(Object.keys(storage), [COLLECTIONS_KEY]);
});


test("imports preserve origin, drop URL credentials and reset status on re-interception", () => {
  const url = "https://example.org/A%20book.epub?token=secret#page";
  assert.equal(sourceOf({}), "local");
  assert.equal(sourceOf({ sourceUrl: url }), "online");
  assert.equal(remoteFilename(url), "A book.epub");
  assert.equal(remoteFilename("https://example.org/get/1"), "downloaded.epub");
  const online = importDetails(null, url);
  assert.deepEqual(online, {
    source: "online", sourceUrl: "https://example.org/A%20book.epub", exportedAt: null
  });
  const exported = { ...online, exportedAt: 123 };
  assert.deepEqual({ ...exported, ...importDetails(exported, null) }, exported);
  assert.deepEqual(importDetails(exported, url), online);
  assert.equal(importDetails({ source: "local" }, url).source, "local");
});
