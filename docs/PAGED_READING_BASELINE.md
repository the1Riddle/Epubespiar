# Continuous reading baseline for paged mode

The reference is main at `e1bf3f2`. Phases 0–2 leave continuous reading as the
only selectable mode. The paged viewport is a separate chunk. Its readiness
flag stays off until a page provider can display a real chapter. Loading a
module must never replace the current reader with an empty viewport.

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
python tests/continuous_reader.py
python tests/reader_stress.py
python tests/chapter_paths.py
python tests/reader_upgrade.py
```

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
