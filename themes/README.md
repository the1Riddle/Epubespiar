# Reader theme gallery

Open a JSON link below and use GitHub’s **Copy raw file** or **Download raw file** button. In an open book, go to **Settings → Appearance → Add theme**. Paste the JSON or select the file, then choose **Preview** and **Install theme**.

These optional palettes use theme format 1. Each screenshot shows the same EPUB after import.

| Light | Dark |
| --- | --- |
| [**Sepia**](sepia.json) · Warm paper and brown ink | [**Polar Night**](polar-night.json) · Slate and ice blue |
| ![Sepia](../docs/theme-previews/sepia.png) | ![Polar Night](../docs/theme-previews/polar-night.png) |
| [**Sea Glass**](sea-glass.json) · Mint and deep teal | [**Mulberry**](mulberry.json) · Plum and soft pink |
| ![Sea Glass](../docs/theme-previews/sea-glass.png) | ![Mulberry](../docs/theme-previews/mulberry.png) |

## Testing imports

Run `pnpm build` and load the extension from `dist/chrome` or `dist/firefox`. The development server already registers every palette here, so importing one there triggers the duplicate ID check.

1. With no saved preference, **System** follows the browser’s light or dark colour scheme. The three bundled palettes are [Light](light.json), [Green](green.json) and [Dark](dark.json).
2. Preview Sepia, then cancel. Your previous theme should return.
3. Install Sea Glass from a file and Polar Night by pasting JSON. Reopen the reader and check that Polar Night is still selected.
4. Try importing Polar Night again. The existing theme should remain unchanged.
5. Install Mulberry, export it, then remove it. The reader should switch to System. Reinstall the exported file to check the round trip.

## Contribute a palette

Start with one of the files above. Choose a unique lowercase ID and save it as `themes/<id>.json`. Update the name, author, version and colours. Follow the [theme format guide](../docs/THEMES.md) and leave the store bundle list unchanged.

Run `node --test tests/themes.test.js` and `pnpm build:themes`. Try the exported JSON in a production build. Check the chapter text, links, controls and sidebar at narrow and wide widths.

Open a pull request with the JSON, a screenshot of a book you can share in `docs/theme-previews/`, and a gallery entry linking both. Include the browser you tested and any known limitations.
