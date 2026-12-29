
<div align="center">
  <a href="https://github.com/rezzcode/Flanreader">
     <img src="public/icon/128.png" alt="Flanreader's Logo" />
  </a>

  <h3 align="center">Flanreader</h3>

  <p align="center">
    <br />
    <a href="https://www.youtube.com/channel/UCDDJVUWta7a-GobYKpvXRLg">View Demo</a>
    ·
    <a href="https://github.com/rezzcode/Flanreader/issues">Report Bug</a>
    ·
    <a href="https://github.com/rezzcode/Flanreader/discussions">Request Feature</a>
  </p>
</div>

<br>

## Introduction

Flanreader opens EPUBs in your browser. Read continuously across chapters, save books for offline reading, or preview a book without adding it to your library.

## Features

### Reading and navigation

- Follow links or use the nested table of contents, then keep scrolling through the next chapter.
- Adjust zoom, font size and themes without leaving the reading view.
- Reopen saved books at your last reading position. The bookshelf shows progress and the most recent 14 books on desktop or 4 on mobile.
- Use **Reader settings → Behavior → Render the entire book** before printing or searching every chapter. This uses more memory.

### Bookshelf and previews

Drop an EPUB onto the reader, use **Open EPUB**, or open a book from the web. By default, Flanreader adds it to your bookshelf.

To preview new books without keeping them, turn off **Reader Settings → Behavior → Auto-add to bookshelf**. The setting applies to future opens. While it’s off, **Add to bookshelf** appears in the toolbar for unsaved books. It saves the open book and your current place without reloading. Closing an unsaved book discards its position.

Books already on the shelf continue to remember your place. Uploading a file directly from the bookshelf always saves it.

### Get the extension

| Firefox | Edge | Chrome |
|-|-|-|
|<a href="https://addons.mozilla.org/en-GB/firefox/addon/epubespiar/"><img width="172" height="60" alt="firefox_badge" src="https://github.com/user-attachments/assets/c2a7391f-eaf0-4507-b8bc-c331647116b1" /></a> |<a href="https://microsoftedge.microsoft.com/addons/detail/mnlangghpjdaaecdfagjleijiahpaaei?hl=vi"><img width="172" height="46" alt="edge_badge" src="https://github.com/user-attachments/assets/ecc90e27-1092-4c3e-9b04-31895b2dc137" /></a> |<a href="https://chromewebstore.google.com/detail/epubespiar/jpebliijmpohifmgjcpfmhfjjeingoho"><img width="172" height="52" alt="chrome_badge" src="https://github.com/user-attachments/assets/76294ed1-9228-4de7-8d31-41675d838a88" /></a> |

### Getting Started

https://github.com/user-attachments/assets/ca7e83c9-84d9-4d01-ac6f-1a946fbaeda7

## Opening a book

Use the extension button to open the reader. Chrome also offers Flanreader in its side panel. Both views share the same library. A sideways swipe on the text moves through the book. Swipes on the toolbar or bookshelf leave your reading position alone.

**Auto-open EPUBs** and **Auto-add to bookshelf** are independent switches under **Reader settings → Behavior**.

| Setting | Default | Effect |
| --- | --- | --- |
| Auto-open EPUBs | Off | When enabled, the extension tries to open HTTPS EPUB downloads in the reader. |
| Auto-add to bookshelf | On | When enabled, the reader keeps new books for offline reading and saves your position. |

Dropping an EPUB link on a supported web page is an explicit request to open the link. On browser-owned pages such as New Tab, automatic opening depends on the browser starting a download.

The original HTTPS transfer continues while the reader tries to open the book. If it finishes first, check the browser’s Downloads list for the file. If the preview fails, the original may be your only usable copy of a one-time link. See [download recovery](docs/DOWNLOAD_RECOVERY.md).

**Online Books** is reserved for saved online books awaiting export. Downloading a copy removes the entry from that collection and keeps the book in **All Books**.

## Development

Use Node.js 22 or later and pnpm. For a local test build on Linux or macOS, run the following commands from the checkout.

```sh
pnpm install --frozen-lockfile
FIREFOX_MANIFEST_EXT_ID=Epubespiar@temporary pnpm build
node scripts/verify-build.mjs
```

Load `dist/chrome` as an unpacked extension or select `dist/firefox/manifest.json` as a temporary add-on. Use the stable Firefox ID for distribution. The individual `build:chrome` and `build:firefox` scripts only bundle UI code and leave out the manifest and content script.

For live reader development, run `pnpm dev` and open [the development reader](http://localhost:8080). Browser download integration requires the installed extension. See [the contributor guide](CONTRIBUTING.md) for tests and packaging.

## Browser Compatibility

The reader requires Chromium 146+ (including Chrome and Edge) or Firefox 148+ for native EPUB chapter sanitization.

Firefox ESR 140 is below the minimum version. In Firefox, open local files with the file picker or drop them directly into the reader. Automatic opening of local `file://` URLs is restricted. See [Firefox local-file support](docs/FIREFOX_LOCAL_FILES.md).

## Resources

- [Contributing to Flanreader](CONTRIBUTING.md) and reader development guides
- [Keyboard shortcuts](docs/KEYBOARD_SHORTCUTS.md)
- [Theme gallery and downloads](themes/README.md)
- [Reader themes](docs/THEMES.md)
- [Continuous reading and memory checks](docs/CONTINUOUS_READING.md)
