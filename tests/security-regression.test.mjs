import test from "node:test";
import assert from "node:assert/strict";
import { canLoadLocalFileFromReader } from "../src/background/downloadPolicy.js";
import { validateFile } from "../src/utils/security.js";
import { MAX_FILE_SIZE, readLimitedBlob } from "../src/services/epubHttps/limitedResponse.js";
import { resolveArchivePath } from "../src/services/epubProcesor/pathUtils.js";

test("EPUB limit applies to input bytes, including the exact boundary", async () => {
  const valid = size => validateFile({ size, type: "application/epub+zip" }, MAX_FILE_SIZE, ["application/epub+zip"]);
  assert.equal(MAX_FILE_SIZE, 104857600);
  assert.equal(valid(0), false);
  assert.equal(valid(MAX_FILE_SIZE), true);
  assert.equal(valid(MAX_FILE_SIZE + 1), false);
  const response = new Response("small", { headers: { "Content-Length": MAX_FILE_SIZE + 1 } });
  await assert.rejects(readLimitedBlob(response), /100 MB/);
  assert.equal(response.bodyUsed, true);
});

test("local interception requires Chromium and confirmed file access", async () => {
  const chromium = "chrome-extension://abc/reader.html";
  const granted = { isAllowedFileSchemeAccess: async () => true };
  assert.equal(await canLoadLocalFileFromReader(chromium, granted), true);
  assert.equal(await canLoadLocalFileFromReader("moz-extension://abc/reader.html", granted), false);
  assert.equal(await canLoadLocalFileFromReader(chromium), false);
  assert.equal(await canLoadLocalFileFromReader(chromium, {
    isAllowedFileSchemeAccess: async () => false,
  }), false);
  assert.equal(await canLoadLocalFileFromReader(chromium, {
    isAllowedFileSchemeAccess: async () => { throw new Error("Unavailable"); },
  }), false);
});
test("EPUB files with missing MIME type are accepted but other extensions are not", () => {
  assert.equal(validateFile({name: "book.epub", type: "", size: 120}, 1_000, ["application/epub+zip"]), true);
  assert.equal(validateFile({name: "book.epub", type: "application/octet-stream", size: 120}, 1_000, ["application/epub+zip"]), true);
  assert.equal(validateFile({name: "book.html", type: "", size: 120}, 1_000, ["application/epub+zip"]), false);
  assert.equal(validateFile({name: "book.epub", type: "", size: 2_000}, 1_000, ["application/epub+zip"]), false);
});
test("remote response rejects declared oversized payload", async () => {
  const response = new Response("data", {headers: {"content-length": "999999"}});
  await assert.rejects(readLimitedBlob(response, 100), /size limit/);
});
test("remote response rejects streamed oversized payload", async () => {
  const response = new Response("a".repeat(101));
  await assert.rejects(readLimitedBlob(response, 100), /size limit/);
});
test("remote response accepts small payload", async () => {
  const blob = await readLimitedBlob(new Response("epub"), 100);
  assert.equal(await blob.text(), "epub");
});

test("EPUB archive assets support encoded filenames, fragments and query parameters", () => {
  const files = {
    "EPUB/images/cover image.png": {},
    "EPUB/images/literal%20name.png": {},
    "EPUB/styles/book.css": {}
  };
  assert.equal(resolveArchivePath("EPUB", "images/cover%20image.png#page=1", files), "EPUB/images/cover image.png");
  assert.equal(resolveArchivePath("EPUB", "images/literal%20name.png", files), "EPUB/images/literal%20name.png");
  assert.equal(resolveArchivePath("EPUB/chapters", "../styles/book.css?v=1", files), "EPUB/styles/book.css");
  assert.equal(resolveArchivePath("EPUB", "images/cover%2Fimage.png", files), "");
  assert.equal(resolveArchivePath("EPUB", "https://evil.example/a.png", files), "");
  assert.equal(resolveArchivePath("EPUB", "javascript:alert(1)", files), "");
});
