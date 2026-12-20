# Reader themes

[Browse the theme gallery](../themes/README.md) for screenshots, importable JSON files and contribution instructions.

Open a book and go to **Settings → Appearance**. System follows the operating system. Light, Green and Dark ship with the reader.

## Install or share a palette

Choose **Add theme** and paste a complete JSON document or select a JSON file. **Preview** applies the colours to the current tab. Editing the text, cancelling, changing tabs in Settings or closing Settings ends the preview. **Install theme** saves the palette locally, selects it and updates other open reader tabs.

Select a palette to **Export JSON**. To make a variation, change its ID and name before importing. Existing IDs are protected. **Remove theme** is available for the selected imported palette and switches the reader back to System. Export a copy before clearing browser data or uninstalling the extension.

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

## Authoring

Use [the source palettes](../themes/) as examples. Each file is at most 64 KiB. IDs start with a lowercase letter and contain up to 48 lowercase letters, digits or hyphens. The ID `auto` is reserved. The name and optional author and version are strings of up to 64 characters each.

The appearance selects the light or dark base palette and EPUB chapter treatment. Supply at least one colour in `variables`. Optional `toolbar`, `sidebar`, `reader`, `bookshelf` and `closeButton` objects override individual components. Explicit global values override inherited component defaults. Green sets `inheritScopes` to false to keep its own component styling while inheriting root defaults.

Use [supported colour keys](../src/ui/reader/styles/themes/format.js) with hex colours, rgba(r,g,b,a), black, white, transparent or a reference to var(--text-color). The extension owns all selectors. URLs, scripts and arbitrary CSS are rejected.

## Development and release

1. Add `themes/<id>.json`. Restart `pnpm dev` to discover new files and check the toolbar, sidebar, bookshelf and chapter content.
2. Run `node --test tests/themes.test.js` and `pnpm build:themes`. The latter writes validated standalone JSON files to `dist/themes/`.
3. Run `pnpm build` to package Chrome and Firefox. Only the IDs listed in [the theme catalog](../scripts/theme-catalog.js) enter the store builds. Keep Light and Dark as bases.
4. Check imports in a store build using an ID absent from the bundled catalog. Verify preview cancellation, reload, a second reader tab, export and removal.

Installed palettes use one localStorage key per ID under `reader-palette:`. The existing `reader-theme` preference and legacy mode migration remain in place. The reader applies a single generated stylesheet and exposes the resolved palette and appearance on the document root. Chapter content inherits variables through the Shadow DOM.
