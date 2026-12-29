// Download listener regression checks. Run with node --test tests/readiness-downloads.mjs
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

test("a URL path or query mentioning an EPUB is not an EPUB download", async () => {
  browser.storage.local.get = async () => ({ interceptDownloads: true });
  const before = opened.length;
  for (const [index, path] of ["notes.epub.txt", "book.epub/page", "page?from=book.epub"].entries()) {
    await downloads.onCreated.emit({ ...item(10 + index), url: "https://example.test/" + path });
  }
  assert.equal(opened.length, before);
});

test("open once, then cancel only after confirmation from the matching reader tab", async () => {
  const file = { ...item(20), filename: "Book.EPUB" };
  const before = opened.length;
  browser.storage.local.get = async () => ({ interceptDownloads: true });
  downloads.search = async () => [file];
  await Promise.all([
    downloads.onCreated.emit(file),
    downloads.onChanged.emit({ id: file.id, filename: { current: file.filename } }),
  ]);
  assert.equal(opened.length, before + 1);
  const message = { type: "PREVIEW_OPENED", url: file.url };
  const sender = { id: browser.runtime.id, url: opened.at(-1), tab: { id: opened.length } };
  const confirm = source => browser.runtime.onMessage.emit(message, source);
  await assert.rejects(confirm({ ...sender, url: "https://example.test/" }), /Unauthorized/);
  await confirm({ ...sender, tab: { id: 12345 } });
  assert.equal(cancelled.includes(file.id), false);
  await confirm(sender);
  await confirm(sender);
  assert.deepEqual(cancelled, [file.id]);
});

test("completed, paused, or abandoned originals remain with the browser", async () => {
  browser.storage.local.get = async () => ({ interceptDownloads: true });
  for (const [index, state] of ["complete", "paused", "closed"].entries()) {
    const file = { ...item(30 + index), mime: "application/epub+zip" };
    downloads.search = async () => [file];
    await downloads.onCreated.emit(file);
    const sender = { id: browser.runtime.id, url: opened.at(-1), tab: { id: opened.length } };
    if (state === "complete") Object.assign(file, { state, exists: true });
    if (state === "paused") file.paused = true;
    if (state === "closed") browser.tabs.onRemoved.emit(sender.tab.id);
    const result = await browser.runtime.onMessage.emit({ type: "PREVIEW_OPENED", url: file.url }, sender);
    assert.equal(result, state === "complete" ? file.id : undefined);
    assert.equal(cancelled.includes(file.id), false);
  }
});

test("disabled auto-open and reader-initiated downloads are never intercepted", async () => {
  const before = opened.length;
  browser.storage.local.get = async () => ({ interceptDownloads: false });
  await downloads.onCreated.emit({ ...item(40), filename: "novel.epub" });
  browser.storage.local.get = async () => ({ interceptDownloads: true });
  await downloads.onCreated.emit({ ...item(41), filename: "novel.epub", byExtensionId: browser.runtime.id });
  assert.equal(opened.length, before);
});
