"""Exercise large EPUBs and repeated imports in an isolated Vite reader profile."""
import os
import random
import struct
import tempfile
import zipfile
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright
from optional_bookshelf import set_auto_add


def png(side):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

    rng = random.Random(42)
    pixels = b''.join(b'\0' + rng.randbytes(side * 3) for _ in range(side))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', side, side, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(pixels, 0)) + chunk(b'IEND', b''))


def make_book(path, count, images, side):
    image = png(side)
    with zipfile.ZipFile(path, 'w') as archive:
        archive.writestr('mimetype', 'application/epub+zip')
        archive.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        manifest, spine = [], []
        for i in range(images):
            archive.writestr(f'{i}.png', image)
            manifest.append(f'<item id="i{i}" href="{i}.png" media-type="image/png"/>')
        for i in range(count):
            manifest.append(f'<item id="c{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            archive.writestr(f'{i}.xhtml', f'<html xmlns="http://www.w3.org/1999/xhtml"><body>'
                             f'<h1>{path.stem} {i}</h1><img src="{i % images}.png"/></body></html>')
        archive.writestr('book.opf', f'<package><metadata><title>{path.stem}</title></metadata><manifest>'
                         + ''.join(manifest) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    browser = (p.firefox.launch() if os.getenv('BROWSER') == 'firefox'
               else p.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN')))
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script("""(() => {
      // Loading a book remounts the toolbar. Only its current handler should remain.
      const handlers = new Set();
      const add = window.addEventListener.bind(window);
      const remove = window.removeEventListener.bind(window);
      window.addEventListener = (type, fn, options) => {
        if (type === 'search-results') handlers.add(fn);
        return add(type, fn, options);
      };
      window.removeEventListener = (type, fn, options) => {
        if (type === 'search-results') handlers.delete(fn);
        return remove(type, fn, options);
      };
      window.toolbarHandlers = handlers;
      const active = new Set();
      const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
      URL.createObjectURL = blob => { const url = create(blob); active.add(url); return url; };
      URL.revokeObjectURL = url => { active.delete(url); revoke(url); };
      window.activeUrls = active;
      const open = indexedDB.open.bind(indexedDB);
      window.connections = 0;
      const transaction = IDBDatabase.prototype.transaction;
      window.writes = 0;
      IDBDatabase.prototype.transaction = function(...args) {
        if (args[1] === 'readwrite') window.writes++;
        return transaction.apply(this, args);
      };
      indexedDB.open = (...args) => {
        const req = open(...args);
        req.addEventListener('success', () => {
          const db = req.result, close = db.close.bind(db);
          window.connections++;
          db.close = () => { window.connections--; close(); };
        });
        return req;
      };
    })()""")
    page.goto(os.getenv('READER_URL', 'http://localhost:8080'))

    def cycle(name, chapters, images, side, jumps):
        path = Path(tmp) / (name + '.epub')
        make_book(path, chapters, images, side)
        page.locator('.hidden-input').set_input_files(path)
        page.locator('#chapter-0 h1').wait_for(timeout=60000)
        assert name in page.locator('#chapter-0 h1').inner_text()
        for i in jumps:
            article = page.locator(f'#chapter-{i}')
            article.evaluate("el => el.scrollIntoView({block:'start'})")
            img = article.locator('img')
            img.wait_for(timeout=10000)
            assert img.evaluate("async el => {await el.decode(); return el.naturalWidth}") == side
            assert page.locator('.chapter-content-host').count() <= 7
        page.keyboard.press('Control+End')
        page.locator('#book-content').wait_for(state='detached', timeout=5000)
        assert page.evaluate('activeUrls.size') == 0
        assert page.evaluate('toolbarHandlers.size') == 1
        page.wait_for_function('connections === 0', timeout=5000)
        if jumps:
            print(name, path.stat().st_size, 'bytes', len(jumps), 'jumps')
        path.unlink()

    set_auto_add(page, False)
    cycle('LongPreview', 1000, 1, 16, [5, 999, 202, 843, 44, 0])
    for i in range(50):
        cycle(f'Preview{i}', 3, 1, 16, [])
    assert page.evaluate('writes') == 0
    assert page.locator('.book-title').count() == 0
    assert page.evaluate("!localStorage.local_readerReadingPositions && !localStorage['reader-has-imported']")
    print("Long preview and 50 more temporary books, no DB writes, positions, open URLs or DB handles")
    page.keyboard.press('Control+Home')
    set_auto_add(page, True)
    cycle('Long', 1000, 1, 16, [5, 999, 202, 843, 44, 0])
    cycle('Illustrated', 32, 32, 1024, [4, 31, 13, 7, 22, 0])
    for i in range(50):
        cycle(f'Book{i}', 3, 1, 16, [])
        if i % 10 == 9:
            print(i + 1, 'cycles, outstanding DB handles', page.evaluate('connections'))
    page.wait_for_function("connections === 0", timeout=3000)
    assert not errors, errors
    browser.close()
