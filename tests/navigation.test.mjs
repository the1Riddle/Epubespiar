import assert from "node:assert/strict";
import test from "node:test";
import { useReaderNavigation } from "../src/composables/reader/useReaderNavigation.js";

function setup(t) {
  globalThis.window = { innerWidth: 1024 };
  t.after(() => { delete globalThis.window; });
  const calls = [];
  const chapters = ["A/index.xhtml", "B/index.xhtml", "B/%E5%9B%B3%204.xhtml"]
    .map(href => ({ href, archivePath: decodeURIComponent(href) }));
  const currentChapter = { value: "A/index.xhtml#old" };
  const navigation = useReaderNavigation({
    bookContent: { value: { scrollToChapter: (...args) => calls.push(args) } },
    chapters: { value: chapters },
    currentChapter,
    sidebarOpen: { value: false },
  });
  return { ...navigation, calls, currentChapter };
}

test("TOC prefers the complete path and rejects ambiguous basenames", t => {
  const { navigateToLocation, calls } = setup(t);
  navigateToLocation("B/index.xhtml#target");
  navigateToLocation("missing/index.xhtml");
  assert.deepEqual(calls, [[1, "target"]]);
});

test("links use the clicked chapter even when another chapter is current", t => {
  const { handleInternalNavigation, calls, currentChapter } = setup(t);
  handleInternalNavigation({ chapterIndex: 1, href: "./図 4.xhtml?lang=ja#%E5%9B%B3" });
  assert.equal(currentChapter.value, "B/%E5%9B%B3%204.xhtml#図");
  handleInternalNavigation({ chapterIndex: 1, href: "../A/index.xhtml" });
  assert.deepEqual(calls, [[2, "図"], [0, null]]);
});

test("local fragments handle existing anchors and literal percent signs", t => {
  const { navigateToLocation, handleInternalNavigation, calls } = setup(t);
  navigateToLocation("#50%");
  handleInternalNavigation({ chapterIndex: 1, href: "#next" });
  assert.deepEqual(calls, [[0, "50%"], [1, "next"]]);
});
