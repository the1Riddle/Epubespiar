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
chapter fraction and overall percentage. Earlier percentage-only records are
approximate because the heights of unread chapters are unknown.

## Search, accessibility and printing

In **Reader settings → Behavior**, enable **Render the entire book** and let
chapters load before using browser Find or printing. Turn it off to return to
windowed rendering. This temporary preference lasts for the reader tab.
Native Find and assistive technology can only see mounted text. Full rendering
also removes the memory savings of chapter eviction.

## Verification

Run `node --test tests/*.mjs`. With the Vite dev server running and Playwright
Chromium installed, run `python tests/continuous_reader.py`. Set `READER_URL`
and `CHROMIUM_BIN` to override the server URL and browser executable.
The test creates 500 synthetic chapters, measures startup and JavaScript heap
after garbage collection, then checks fragment navigation, layout corrections,
reopening, zoom, bidirectional scrolling and full rendering.

These measurements exclude browser process and GPU memory. The original archive
stays in memory while open. A single exceptionally large chapter or image can
still use substantial memory. The 100 MiB input policy is unchanged.
