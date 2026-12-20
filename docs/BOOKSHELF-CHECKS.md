# Bookshelf and toolbar checks

## Drawer measurements against `20d9a13`

Headless Firefox 162.0 on Debian 13, 1366 × 784 CSS pixels. The test served the Firefox reader bundle on loopback and reused the same IndexedDB shelf across variants. It contained one imported EPUB and 150 synthetic records with 256 KiB File objects, generated 125 × 190 PNG covers and distinct opening dates.

Each sample started on a requestAnimationFrame callback that activated the toolbar toggle. Record the largest gap between callbacks over at least 540 ms, extending the window until the Vue entry or exit transition finishes. Activate the toolbar programmatically for closing because the open drawer covers it. Count getAll calls on the books store separately for each direction.

Run A, B, C, C, B, A. In each block, start with the shelf closed, warm up with one open and close, then record three pairs. Run the combined build separately in two blocks with the same procedure. Values below are the median and range of six peak gaps in milliseconds per direction.

| Variant | Open | Close | Reads per open / close |
| --- | --- | --- | --- |
| A · Original | 224.9 (66.9–449.9) | 183.3 (50.2–233.8) | 1 / 1 |
| B · Disable only drawer backdrop and card button blur | 116.5 (83.3–150.2) | 25.2 (17.4–50.6) | 1 / 1 |
| C · Skip only the toolbar refresh, retaining blur | 200.0 (146.1–266.7) | 99.9 (82.8–183.3) | 0 / 0 |
| Combined build, including reuse of storage order | 116.6 (50.4–182.8) | 25.0 (17.3–100.3) | 0 / 0 |

Blur removal had the largest effect here. Opening still mounts all matching cards. These numbers are sensitive to host load and rendering backend. Repeat on Fedora with the affected display, hardware acceleration settings and shelf before drawing a conclusion about that machine.

## Regression checks

Run `pnpm build` first. Use Python with Playwright, Chromium, Selenium and geckodriver available.

- `python tests/bookshelf_browser.py` checks unchanged toggles, canvas reads, import, ordering, deletion, another open tab and reload.
- `python tests/theme_browser.py` checks preview and the low-contrast warning and fails on the Canvas2D readback warning.
- `FIREFOX=/path/to/firefox python tests/toolbar_firefox.py` tests the unpacked Firefox build in a disposable profile. Repeat with the FireDragon executable and the same build directory. Set `FIREFOX_BUILD` to override `dist/firefox`. The test uses browser UI automation to pin and click the extension action before navigating directly. It leaves the manifest untouched.

Firefox 162.0 and FireDragon 13.15.1 both opened a new reader tab via the toolbar and loaded the direct URL with the original build and the combined build. If startup fails locally, match the extension UUID in the first console error after a reload in about:debugging to the reader's own origin. Record the exact URL, including the module path.
