# Continuous reading baseline for paged mode

New books open in continuous scrolling. Use the toolbar layout button or
**Alt+P** to switch at the current passage. Flanreader remembers the last
mode and paged layout for each book in its existing reading position.
Older positions without a layout open in continuous mode.

Open **Settings → Behavior → Reading layout** to choose a layout. Continuous
mode shows the book percentage in the toolbar. In paged mode a thin bar
along the toolbar's lower edge shows progress through the book. The footer
counts pages within each chapter. Click the facing page to make it the
anchor for reflow.

The bar updates when a turn lands. Cancelling a turn leaves it unchanged.
It fills when the last page is visible, including when a book fits on one
screen. Switching between one and two pages can bring the last page into
view or move it to the next spread. The reader checks this after reflow
using only the chapters it has already laid out.

| Reading layout | Behavior |
| --- | --- |
| Continuous | Existing virtual scrolling, including the optional full-book setting |
| Paged · Auto | Two pages at 900 CSS pixels of available reader width, one below that |
| Single page | One page at any width |
| Two pages | Two pages from 640 CSS pixels, one on narrower screens |

## Using page turns

Use the left and right arrow keys, footer buttons, a horizontal swipe or a tap
at either outside edge. Start a mouse drag near the outer edge, then pull
inward. Grab the top or bottom quarter of the edge for a diagonal fold.
Moving the pointer vertically changes its angle. The middle half of the
edge gives a straight fold. Drag back to the edge before releasing to cancel. Links, form controls, code blocks and tables
retain their own interactions. Start mouse text selection in the center.

In **Settings → Behavior → Page transition**, choose Flip, Slide or None.
The system reduced-motion setting takes priority. The paged bundle contains
all turn styles and gesture handlers.

In Flip, the current spread stays still. A forward turn reveals the next
right page underneath, with the next left page printed on the reverse of
the turning sheet. A backward turn exchanges those roles. In single-page
mode the reverse shows the current page faintly through the paper.
The crease bisects the line from the original corner to the dragged corner.
Both faces use that same cut. Release animates from the current fold and
publishes the new location only when the page lands. Keyboard and button
turns use the same geometry over 560 ms.

During a turn the chapter manager holds the visible and incoming pages.
It retains at most four chapter hosts across both spreads, including
temporary views when multiple faces need different columns of the same
chapter. Those views share the chapter's existing object URLs. Large
chapters can therefore cost extra layout and DOM memory during a turn.
Completion and cancellation remove temporary hosts and restore the normal
preload window. Switching modes or resizing cancels an in-flight fold.

The fold tests check that both edges align. The paged browser test holds a
pointer mid-turn, compares pixels on the stationary page, checks both
incoming chapters, changes the angle and verifies the original spread
after a cancellation and a return turn.

## Passage handoff

Mode changes carry a chapter href, content offset and progress. An unchanged
continuous layout can reuse a block and pixel offset. If typography or width
changes, a live text range or media fraction locates the passage. Keep that
logical location through reflow until the reader navigates. A cancelled drag
does not publish a new location.

Continuous mode limits the chapter width before applying zoom so that
both edges stay within the scroll area. Long words can wrap on narrow
screens. Changing the zoom midway through a paragraph keeps the first
visible character in view as the lines wrap again.

Run `python tests/reading_modes.py` after building. It exercises 100 mode
switches, checks the actual character on screen, changes typography and
viewport size, tests pointer and touch input, then closes and reopens a book.
The phone test switches to scrolling at 125% zoom, checks the text bounds
at 150% in portrait and landscape, and returns to 100% on a 320 px screen.

## Phases 3–5

The paged renderer loads on demand. It uses CSS columns in the same sanitized
Shadow DOM as continuous reading. The column width and gap determine where a
page begins. Text ranges and media positions map logical offsets to columns.
A resize, typography change or late image load remeasures the visible spread.
A page turn can cross a chapter boundary in either direction.

When entering an illustrated chapter, the reader checks local images with
missing dimensions one at a time before counting columns. Otherwise a
backward turn can land several pages short of the chapter's end. Temporary
page faces share these dimensions, which expire when the chapter unmounts.
The images in the text keep their lazy loading behavior.

At rest, the window holds one or two mounted chapters. The chapter manager may prepare
one neighboring chapter on either side under the existing 32 MiB speculative
resource budget and two-read concurrency limit. The browser lays out each
mounted chapter in full, so a single unusually large chapter can still cost
time and memory. No array of per-page HTML copies or whole-book page count
is built. Object URLs belong to the chapter manager.

Run `python tests/paged_reader.py` after the production build to check the
packaged reader in Chromium or Firefox. The test uses a generated 500-chapter EPUB and checks
cross-chapter navigation, late image sizing, illustration fit, fragment jumps,
reflow, narrow viewports, bounded mounts and URL cleanup. The phase 0
measurements below are the historical reference for continuous reading,
based on main at `e1bf3f2`.

Run `python tests/paged_walk.py` to turn through an illustrated book in
both directions at 1200 and 510 CSS pixels. It uses reduced motion to check
the page sequence, progress, visible images and mounted chapter count
independently of the animation tests. Set `EPUB_TEST_FILE` to the path of a
local multi-chapter EPUB to run the same checks with your own book.

## Chromium results

Production Chrome reader, headless Chromium 158, Linux, frozen pnpm lockfile.
The browser loaded the built reader over localhost. These measurements do
not include extension installation, file downloads or browser startup.

| 500-chapter fixture | Main | Phases 0–2 |
| --- | ---: | ---: |
| Median first chapter mount, 20 opens per build | 142.45 ms | 143.70 ms |
| Observed range | 112–240 ms | 116–239 ms |
| Initial mounted chapter hosts | 3 | 3 |
| Median JS heap after GC, 5 opens per build | 10,066,068 B | 10,087,340 B |
| Absolute restored passage error | 0.125 px | 0.125 px |

An initial five-run Playwright wall-clock sample gave medians of 230.3 and
246.5 ms. Its polling interval obscured the mount time. The longer comparison
used a MutationObserver in the browser, alternating builds in ABBA order in
fresh contexts. The direct mount difference was under 1% with substantial
run-to-run variation. Neither metric measures paint time or decoded image memory.

## Final regression checks

The same 500-chapter continuous fixture was opened in 20 fresh Chromium
contexts per build, alternating main (`e1bf3f2`) and the feature branch in
ABBA order. The mount timer starts at file drop and stops when the first
chapter heading appears in its shadow root. Heap samples follow a 400 ms
settling interval and forced garbage collection.

| Continuous reading | Main | Paged feature enabled, continuous selected |
| --- | ---: | ---: |
| Median first mount | 141.15 ms | 140.45 ms |
| Observed range | 121–210.1 ms | 116.8–430.5 ms |
| Initial chapter hosts in every run | 3 | 3 |
| Median JS heap after GC | 10,083,170 B | 10,117,026 B |

The median heap difference was 33,856 bytes (0.34%). The slowest feature
run took substantially longer, so these samples give no assurance about
worst-case latency. The heap figures exclude decoded graphics and native
browser allocations.

Chromium 158 and Firefox 153 passed the 100-switch handoff, full-book
toggle, 1,000-chapter jumps, large illustrated book and 50 open/close
cycles. Each close released the tracked object URLs and database handles.
The fragment test follows a link and changes from a wide spread to a narrow
page and back. The linked text must remain visible through both changes.

The extension audit uses 7-Zip's standard Deflate compression for the
145,000-byte ZIP limit. The reader reuses the manifest's 128 px icon as
its favicon. The original 64 px asset remains in the artwork directory.

## Repeating the checks

Build both revisions with `pnpm install --frozen-lockfile` and `pnpm build`.
Serve each dist/chrome directory on a separate localhost port. Use the
feature branch's test harness for both builds, changing READER_URL per run.

```sh
node --test tests/*.test.mjs tests/*.test.js
node scripts/verify-build.mjs
export CHROMIUM_BIN=/path/to/chromium
export CHROMIUM="$CHROMIUM_BIN"
export READER_URL=http://127.0.0.1:8080/reader.html
python tests/paged_reader.py
python tests/paged_walk.py
python tests/reading_modes.py
python tests/continuous_reader.py
python tests/reader_stress.py
python tests/chapter_paths.py
python tests/reader_upgrade.py
```

For Firefox, serve dist/firefox instead, set `BROWSER=firefox` and rerun
the paged, reading modes, continuous, stress and chapter paths tests.
The paged reader, page walk and reading modes tests serve the matching build themselves.

The upgrade test serves the local feature build itself. It checks percentage
and version 2 restores, a simulated paged location, version 3 writes, and
absence of paged chunk requests while scrolling.

## Position compatibility

Keep the existing book key, chapter href, overall percentage, block and
pixel offset. Version 3 adds a mode and a chapter-local content offset when
a visible run is available. Count non-whitespace UTF-16 units in the rendered
chapter body, treating each media subtree as one unit. A media fraction
locates a point within tall artwork. Page numbers and generated controls
must never enter this coordinate system.

Continuous restores prefer their original pixel anchors and chapter fraction.
A paged location resolves against the mounted chapter only. No whole-book
pass is required. Capture happens on a debounced save or explicit flush,
outside the scroll frame. Zoom and font changes still use the local anchors.
