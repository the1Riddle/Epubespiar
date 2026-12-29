# Continuous EPUB rendering

The reader keeps one scroll container. Each spine item has an article with a
minimum height of one viewport. An unread chapter starts at this estimate.
A measured chapter keeps its last height when its content is unmounted.
The scrollbar length and global percentage can change as chapters are measured.

- `parseEpubArchive` reads package data and returns a chapter reader backed by the open ZIP.
- `chapterManager` runs up to two reads and replaces the pending queue when the viewport moves.
- `resourceCache` shares image URLs and stylesheet text by resolved path. The last
  chapter to release an image revokes its URL. The 32 MiB soft budget stops
  speculative preloads. It excludes decoded pixels, DOM, chapter text and ZIP data.
- `useVirtualChapters` uses binary search over the article boxes and updates
  the window on animation frames. It keeps visible chapters, directional
  neighbors, and chapters with focus or a detected selection. Height changes
  above the viewport are compensated in scaled coordinates.

Saved positions include the chapter href, a block index and its viewport offset,
chapter fraction and overall percentage. Within a long paragraph the reader
also records a character offset and the line's distance from the top of the
viewport. This keeps the same text in view after zoom, rotation or reopening.
If only part of the final line remains, the next visible block provides the
reference point. Earlier percentage-only records are approximate because the
heights of unread chapters are unknown.

Only a block that intersects the viewport can anchor a bookmark. When no supported block is visible, the reader uses the fraction through the current chapter. A pending jump or an unloaded chapter cannot replace a saved location. Scrolls and explicit navigation update progress. Closing an untouched tab leaves newer progress in other tabs intact.

The reader waits 700 ms after movement to reduce writes. If the page unloads before a write finishes, it keeps a small local checkpoint for the saved book. The shelf and reader use the newest timestamp. Deleting the book also removes its checkpoint and closes the removed copy in other open tabs. Temporary previews never store these checkpoints.

## Search, accessibility and printing

In **Reader settings → Behavior**, enable **Render the entire book** and let
chapters load before using browser Find or printing. Turn it off to return to
windowed rendering. This temporary preference lasts for the reader tab.
Native Find and assistive technology can only see mounted text. Full rendering
also removes the memory savings of chapter eviction.

## Verification

Run `node --test tests/*.test.mjs tests/*.test.js` for the unit suite. With the Vite dev server
running and Playwright browsers installed, run the following from the repository root.

```sh
python tests/reader_reflow.py -v
BROWSER=firefox python tests/reader_reflow.py -v
python tests/continuous_reader.py
BROWSER=firefox python tests/continuous_reader.py
python tests/reader_stress.py
BROWSER=firefox python tests/reader_stress.py
```

Set `READER_URL` to override the default server at `http://localhost:8080`.
Set `CHROMIUM_BIN` to use a system Chromium executable.

The continuous reader test creates 500 synthetic chapters. It queues a scroll
frame while the preceding chapter grows, then checks fragment navigation,
position restoration and zoom within two CSS pixels. It exercises scrolling
in both directions and the full rendering option. Chromium also reports
JavaScript heap after garbage collection.

The stress test creates a 1,000-chapter EPUB and an illustrated EPUB of about
96 MiB in a temporary directory. It jumps between distant chapters, decodes
images and opens and closes 50 additional books in an isolated browser profile.
It tracks calls to open and close IndexedDB connections and create and revoke
Blob URLs. These checks cover resource ownership and cannot establish that
all browser allocations have been reclaimed.

These measurements exclude browser process and GPU memory. The original archive
stays in memory while open. A single exceptionally large chapter or image can
still use substantial memory. The 100 MiB input policy is unchanged.
