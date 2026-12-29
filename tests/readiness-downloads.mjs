// Focused listener checks for the testing branch. Run with node --test tests/readiness-downloads.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

function event() {
  return { addListener(handler) { this.emit = handler; } };
}

// Use the actual background listeners with a controllable browser event order.
const opened = [];
const cancelled = [];
const downloads = {
  onCreated: event(), onChanged: event(), onErased: event(),
  cancel: async id => cancelled.push(id),
  erase: async () => {},
};
const browser = globalThis.browser = globalThis.chrome = {
  downloads,
  action: { onClicked: event() },
  tabs: {
    onRemoved: event(),
    create: async ({ url }) => ({ id: opened.push(url) }),
  },
  runtime: {
    id: "reader-test",
    getURL: path => "chrome-extension://reader-test/" + path,
    onMessage: event(), onInstalled: event(),
  },
  storage: { local: {} },
};
await import("../src/background/index.js");

function item(id) {
  return { id, state: "in_progress", mime: "application/octet-stream",
    filename: "", url: "https://example.test/download/" + id };
}

for (const delayed of [false, true]) {
  test("late EPUB filename with " + (delayed ? "pending" : "completed") + " settings read", async () => {
    const first = item(delayed ? 2 : 1);
    const filename = "/Downloads/book.epub";
    const settings = Promise.withResolvers();
    browser.storage.local.get = () => settings.promise;
    downloads.search = async () => [{ ...first, filename }];
    const created = downloads.onCreated.emit(first);
    if (!delayed) {
      settings.resolve({ interceptDownloads: true });
      await created;
    }
    const changed = downloads.onChanged.emit({ id: first.id, filename: { current: filename } });
    await setImmediate();
    settings.resolve({ interceptDownloads: true });
    await Promise.all([created, changed]);
    assert.equal(opened.filter(url => new URL(url).searchParams.get("file") === first.url).length, 1);
  });
}

test("a plain text attachment named notes.epub.txt stays with the browser", async () => {
  browser.storage.local.get = async () => ({ interceptDownloads: true });
  const file = { ...item(3), filename: "/Downloads/notes.epub.txt", mime: "text/plain" };
  downloads.search = async () => [file];
  const before = opened.length;
  await downloads.onCreated.emit(file);
  assert.equal(cancelled.includes(file.id), false, "the original text download was cancelled");
  assert.equal(opened.length, before);
});
