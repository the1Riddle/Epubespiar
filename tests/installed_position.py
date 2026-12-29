"""Exercise the unpacked Chrome extension using only generated EPUBs."""
from datetime import datetime, timedelta, timezone
import hashlib
from pathlib import Path
import struct
import tempfile
import unittest
import zipfile
import zlib

from playwright.sync_api import expect, sync_playwright

from chapter_paths import exercise_paths, write_book as write_paths
from reader_controls import check_controls
from publisher_styles import check_publisher_styles
from reading_progress import check_progress

DIST = Path(__file__).resolve().parents[1] / "dist" / "chrome"


def illustration():
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))

    header = struct.pack(">IIBBBBB", 500, 1200, 8, 2, 0, 0, 0)
    pixels = (b"\x00" + b"\x4a\x80\x94" * 500) * 1200
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))


def write_book(path, sized):
    dimensions = ' width="500" height="1200"' if sized else ''
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as book:
        book.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        book.writestr("META-INF/container.xml",
                      '<container><rootfile full-path="book.opf"/></container>')
        book.writestr("tall.png", illustration())
        manifest = ['<item id="image" href="tall.png" media-type="image/png"/>']
        spine = []
        for i in range(48):
            manifest.append(f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            link = '<a href="c24.xhtml#passage">Jump to illustrated passage</a>' if i == 0 else ''
            text = ''.join(f'<p>Paragraph {j} of chapter {i}</p>' for j in range(12 + i % 10))
            book.writestr(f'c{i}.xhtml', f'<html xmlns="http://www.w3.org/1999/xhtml"><body>'
                          f'<h1>Chapter {i}</h1>{link}<img{dimensions} src="tall.png"/>'
                          f'<p id="passage">Unique passage {i}</p>{text}</body></html>')
        book.writestr('book.opf', '<package><metadata><title>Illustrated</title></metadata><manifest>'
                      + ''.join(manifest) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')


def offset(page, zoom):
    target = page.locator('#chapter-24 #passage')
    target.wait_for()
    assert target.inner_text() == "Unique passage 24"
    image = page.locator('#chapter-24 img')
    image.evaluate("img => img.decode()")
    page.wait_for_function("""height => {
      const img = document.querySelector('#chapter-24 .chapter-content-host')
        ?.shadowRoot?.querySelector('img');
      return img?.naturalHeight === 1200 && Math.abs(img.getBoundingClientRect().height - height) < 1;
    }""", arg=1200 * zoom / 100)
    page.wait_for_timeout(400)
    return target.evaluate("""el => el.getBoundingClientRect().top -
        document.querySelector('#book-content').getBoundingClientRect().top""")


def exercise(page, path, zoom):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(15000)
    page.locator("input.hidden-input").set_input_files(path)
    page.get_by_text("Jump to illustrated passage", exact=True).click()
    page.locator('#chapter-24 #passage').wait_for()
    if zoom == 110:
        page.get_by_title('Zoom In', exact=True).click()
    before = offset(page, zoom)
    key = 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest()
    page.wait_for_function("""async key => {
      const result = await chrome.storage.local.get('readerReadingPositions');
      const pos = result.readerReadingPositions?.[key];
      return pos?.chapterHref === 'c24.xhtml' && pos.block === 1 && Math.abs(pos.blockOffset) <= 2;
    }""", arg=key, polling=100)
    # Match the reproduction pause after navigation and the first storage write.
    page.wait_for_timeout(1300)
    page.reload()
    page.locator('.book-info').first.click()
    after = offset(page, zoom)
    print(f'{path.name} {zoom}% before={before:.3f}px restored={after:.3f}px')
    assert max(abs(before), abs(after), abs(after - before)) <= 2, (before, after)
    page.locator('#book-content').evaluate("root => root.scrollTop += 250")
    moved = offset(page, zoom)
    assert abs(moved - after + 250) <= 2, moved
    assert not errors, errors


def check_last_opened(page, path):
    # Illustrated should remain in Recents even after a long break.
    future = datetime.now(timezone.utc) + timedelta(days=90)
    page.clock.set_fixed_time(future)
    shelf = page.get_by_title('Open Bookshelf', exact=True).first
    books = page.locator('.book-info')
    recent = page.locator('.collection-item').filter(has_text='Recently Opened')
    write_paths(path)
    shelf.click()
    page.locator('.file-input-hidden').set_input_files(path)
    paths = books.filter(has_text='Paths')
    expect(paths).to_be_visible()
    expect(paths.locator('.last-opened')).to_have_count(0)
    expect(page.get_by_text('Local Books', exact=True)).to_have_count(0)
    expect(recent.locator('.collection-count')).to_have_text('1')
    recent.click()
    expect(page.locator('.book-title')).to_have_text(['Illustrated'])
    page.get_by_text('All Books', exact=True).click()
    expect(books).to_have_count(2)

    paths.click()
    page.locator('#chapter-0 h1').filter(has_text='start.xhtml').wait_for()
    page.clock.set_fixed_time(future + timedelta(days=1))
    shelf.click()
    expect(books.first).to_contain_text('Paths')
    expect(books.first.locator('.last-opened')).to_have_text('1d ago')
    books.filter(has_text='Illustrated').click()
    page.locator('#chapter-24 #passage').wait_for()
    shelf.click()
    expect(recent.locator('.collection-count')).to_have_text('2')
    page.reload()
    recent.click()
    expect(books).to_have_count(2)
    expect(books.first).to_contain_text('Illustrated')
    expect(books.first.locator('.last-opened')).to_have_text('Just now')
    print('Last opened dates, recent books and ordering passed')


def check_recent_limits(page):
    # Add 100 entries between the two existing visits in this temporary profile.
    page.evaluate("""() => new Promise((resolve, reject) => {
        const request = indexedDB.open('EpubReaderDB');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction('books', 'readwrite');
            const books = tx.objectStore('books');
            for (let i = 1; i <= 100; i++) {
                books.add({id: 'test-' + i, title: 'A long sample book title ' + i,
                    author: 'Example Author', lastOpened: new Date(Date.now() - i * 60000).toISOString()});
            }
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
        };
    })""")
    page.reload()
    recent = page.locator('.collection-item').filter(has_text='Recently Opened')
    recent.click()
    titles = page.locator('.book-title')
    for width, height, limit in [(1366, 768, 14), (390, 844, 4), (320, 640, 4), (1920, 1080, 14)]:
        page.set_viewport_size({'width': width, 'height': height})
        expect(titles).to_have_text(['Illustrated'] + [
            f'A long sample book title {i}' for i in range(1, limit)])
        if width < 1024:
            page.locator('.collections-toggle-mobile').click()
        expect(recent.locator('.collection-count')).to_have_text(str(limit))
        if width < 1024:
            recent.click()
        page.wait_for_function("""() => {
            const shelf = document.querySelector('.books-container');
            return shelf.scrollHeight <= shelf.clientHeight + 1;
        }""", timeout=3000)
    page.get_by_text('All Books', exact=True).click()
    expect(titles).to_have_count(102)
    print('Responsive recent book limits and full library passed')


class InstalledPosition(unittest.TestCase):
    def test_restore(self):
        with sync_playwright() as p:
            for sized in (False, True):
                for zoom in (100, 110):
                    with self.subTest(sized=sized, zoom=zoom), tempfile.TemporaryDirectory() as tmp:
                        path = Path(tmp) / ('sized.epub' if sized else 'unsized.epub')
                        write_book(path, sized)
                        context = p.chromium.launch_persistent_context(
                            str(Path(tmp) / 'profile'), channel='chromium', headless=True,
                            viewport={'width': 1280, 'height': 800},
                            args=[f'--disable-extensions-except={DIST}', f'--load-extension={DIST}'])
                        try:
                            worker = (context.service_workers[0] if context.service_workers else
                                      context.wait_for_event('serviceworker', timeout=20000))
                            self.assertTrue(worker.url.startswith('chrome-extension://'))
                            extension_id = worker.url.split('/')[2]
                            page = context.new_page()
                            page.goto(f'chrome-extension://{extension_id}/reader.html')
                            self.assertEqual(page.evaluate('chrome.runtime.id'), extension_id)
                            print(page.evaluate('navigator.userAgent'), page.url)
                            if not sized and zoom == 100:
                                panel = page.evaluate("chrome.sidePanel.getOptions({})")
                                self.assertTrue(panel["enabled"])
                                self.assertEqual(panel["path"], "reader.html")
                                # The declared panel and toolbar share a single reader entry.
                                page.set_viewport_size({"width": 360, "height": 740})
                                expect(page.get_by_title("Open Bookshelf")).to_be_visible()
                                page.set_viewport_size({"width": 1280, "height": 800})
                            exercise(page, path, zoom)
                            if sized and zoom == 110:
                                check_last_opened(page, Path(tmp) / "paths.epub")
                                check_recent_limits(page)
                            if sized and zoom == 100:
                                page.keyboard.press("Control+End")
                                page.locator("#book-content").wait_for(state="detached")
                                check_progress(page, Path(tmp) / "progress.epub")
                            if not sized and zoom == 100:
                                page.keyboard.press('Control+End')
                                page.locator('#book-content').wait_for(state='detached')
                                exercise_paths(page, Path(tmp) / 'paths.epub')
                                session = context.new_cdp_session(page)
                                window = session.send('Runtime.evaluate', {'expression': 'window'})
                                listeners = session.send('DOMDebugger.getEventListeners', {
                                    'objectId': window['result']['objectId']
                                })['listeners']
                                self.assertEqual(sum(item['type'] == 'search-results'
                                                     for item in listeners), 1)
                                controls = context.new_page()
                                controls.add_init_script('delete window.Sanitizer; delete Element.prototype.setHTML')
                                controls.goto(f'chrome-extension://{extension_id}/reader.html')
                                assert controls.evaluate("typeof Sanitizer") == "undefined"
                                check_controls(controls, Path(tmp) / 'controls.epub')
                                for reader in (page, controls):
                                    reader.keyboard.press('Control+End')
                                    reader.locator('#book-content').wait_for(state='detached')
                                    check_publisher_styles(reader, Path(tmp) / 'styles.epub')
                                print('Fallback chapter rendering, panel buttons and shortcuts passed')
                        finally:
                            context.close()


if __name__ == '__main__':
    unittest.main()
