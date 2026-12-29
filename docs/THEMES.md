# Reader themes

[Browse the theme gallery](../themes/README.md) for screenshots, importable JSON files and contribution instructions.

Open a book and go to **Settings → Appearance**. System follows the operating system. Light, Green and Dark ship with the reader.

## Install or share a palette

Choose **Add theme** and paste a complete JSON document or select a JSON file. **Preview** applies the colours to the current tab. Editing the text, cancelling, changing tabs in Settings or closing Settings ends the preview. **Install theme** saves the palette locally, selects it and updates other open reader tabs.

Select a palette to **Export JSON**. To make a variation, change its ID and name before importing. Built-in IDs are protected. To update an imported palette, use its original ID and a higher numeric version such as 1.2.0. You can preview the changes before confirming replacement. Equal and older versions are rejected. For non-numeric versions, export a backup and use a new ID. **Remove theme** is available for the selected imported palette and switches the reader back to System. Export a copy before clearing browser data or uninstalling the extension.

Try this partial palette.

```json
{
  "schemaVersion": 1,
  "id": "paper",
  "name": "Paper",
  "appearance": "light",
  "variables": {
    "--background-color": "#f4ecd8",
    "--content-bg": "#f4ecd8",
    "--content-text": "#503c28",
    "--text-color": "#503c28",
    "--epub-container-bg": "#fff8e9"
  }
}
```

**Browse themes on GitHub** opens the [gallery on the development fork](https://github.com/the1Riddle/Epubespiar/tree/main/themes) in a new tab. The same [theme sources](../themes/) are part of this checkout. Themes are imported manually. The reader warns about low contrast between the palette’s page and text colours. Books with their own styles can look different. **Reset to System** returns to automatic appearance without deleting the selected theme.

## Authoring

Use [the source palettes](../themes/) as examples. Each file is at most 64 KiB. IDs start with a lowercase letter and contain up to 48 lowercase letters, digits or hyphens. The ID `auto` is reserved. The name and optional author and version are strings of up to 64 characters each.

The appearance selects the light or dark base palette and EPUB chapter treatment. Supply at least one colour in `variables`. Optional `toolbar`, `sidebar`, `reader`, `bookshelf` and `closeButton` objects override individual components. Explicit global values override inherited component defaults. Green sets `inheritScopes` to false to keep its own component styling while inheriting root defaults.

The reader uses `--epub-container-bg` and `--text-color` for the page and accepts `--content-bg` and `--content-text` as aliases. The `reader` section overrides `variables`. Within each section the page keys take priority.

Use [supported colour keys](../src/ui/reader/styles/themes/format.js) with hex colours, rgba(r,g,b,a), black, white, transparent or a reference to var(--text-color). The extension owns all selectors. URLs, scripts and arbitrary CSS are rejected.

## Development and release

1. Add `themes/<id>.json`. Restart `pnpm dev` to discover new files and check the toolbar, sidebar, bookshelf and chapter content.
2. Run `node --test tests/themes.test.js` and `pnpm build:themes`. The latter writes validated standalone JSON files to `dist/themes/`.
3. Run `pnpm build` to package Chrome and Firefox. Only the IDs listed in [the theme catalog](../scripts/theme-catalog.js) enter the store builds. Keep Light and Dark as bases.
4. Check imports in a store build using an ID absent from the bundled catalog. Verify preview cancellation, reload, a second reader tab, export and removal.

The extension saves imported palettes and the selected ID together in extension local storage under `reader-palettes-v1` and `reader-theme`. It migrates the previous `reader-palette:` entries on first use. A localStorage snapshot supports early rendering and standalone development. Each palette is validated independently on read. Missing or invalid selections fall back to System. Changes are serialized with Web Locks where available.

## Browser regression tests

Build both targets before testing. The Python test dependencies are optional and stay out of the extension packages.

- Run `python -m pip install playwright selenium` in a virtual environment. Install Chromium with `python -m playwright install chromium` or set `CHROMIUM` to a local executable.
- Run `python tests/theme_browser.py` for a 360 × 640 touch viewport in Chromium. It serves the built reader on loopback and checks automatic selection, preview isolation, file and text imports, updates, export, contrast warnings and removal.
- With Firefox and geckodriver available, run `python -B tests/theme_firefox.py`. Set `FIREFOX` if needed. The test uses a disposable profile, a temporary extension ID and Firefox automation access to navigate to the extension page. It clears the local cache before restarting, verifies extension storage and checks 100 palettes at a narrow width.
- To test migration, set `OLD_FIREFOX_BUILD` to the previous unpacked Firefox build directory containing `manifest.json`. Use a build with the original localStorage import feature. The test installs Sepia there before loading the current version.

For native Android testing, use Firefox on an Android device and repeat the [gallery import checklist](../themes/README.md#testing-imports). Check the file picker, paste, preview cancellation and scrolling with the keyboard open.
