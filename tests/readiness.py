"""Regression checks for saved positions and reader interactions. Run after pnpm build.

    python tests/readiness.py -v
    BROWSER=firefox python tests/readiness.py -v
"""
import os
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from optional_bookshelf import set_auto_add
from theme_browser import make_book


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Readiness(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        firefox = os.getenv("BROWSER") == "firefox"
        cls.browser = (pw.firefox if firefox else pw.chromium).launch()
        cls.addClassCleanup(cls.browser.close)
        build = "dist/firefox" if firefox else "dist/chrome"
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=build))
        cls.addClassCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        cls.url = f"http://127.0.0.1:{server.server_port}/reader.html"

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.book = Path(folder.name) / "book.epub"
        self.context = self.browser.new_context()
        self.addCleanup(self.context.close)
        self.context.set_default_timeout(6000)
        self.page = self.context.new_page()
        self.page.goto(self.url)

    def open_book(self, text=None):
        text = text or "".join(f"<p>Line {i}</p>" for i in range(250))
        make_book(self.book, "First", text)
        self.page.locator("#epub-upload").set_input_files(self.book)
        self.page.get_by_text("Publisher colours").wait_for()
        self.page.wait_for_function("document.querySelector('#book-content').scrollHeight > 3000")

    def move(self, percent):
        self.page.locator("#book-content").evaluate(
            "(e, n) => e.scrollTop = n / 100 * (e.scrollHeight - e.clientHeight)", percent
        )
        expect(self.page.locator(".page-indicator")).to_have_text(f"{percent} of 100%")

    def wait_for_save(self, percent):
        self.page.wait_for_function("""n =>
            Object.values(JSON.parse(localStorage.local_readerReadingPositions || '{}'))
                .some(p => Math.abs(p.scrollPercentage - n) < 1)""", arg=percent)

    def test_ordinary_reopen(self):
        self.open_book()
        self.move(63)
        self.wait_for_save(63)
        self.page.reload()
        self.page.locator(".book-info").click()
        expect(self.page.locator(".page-indicator")).to_have_text("63 of 100%")

    def test_close_during_restore(self):
        page = self.page
        self.open_book()
        self.move(63)
        self.wait_for_save(63)
        page.keyboard.press("Control+End")
        page.locator("#book-content").wait_for(state="detached")
        # Close at the first opportunity, without depending on CPU or ZIP speed.
        page.evaluate("""() => {
            const observer = new MutationObserver(() => {
                if (!document.querySelector('.epub-reader:not([inert]) #book-content')) return;
                observer.disconnect();
                document.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'End', code: 'End', ctrlKey: true, bubbles: true, cancelable: true
                }));
                window.attemptedClose = true;
            });
            observer.observe(document.body, {subtree: true, childList: true, attributes: true});
        }""")
        page.locator(".book-info").click()
        page.wait_for_function("window.attemptedClose")
        page.locator(".book-info").click()
        expect(page.locator(".page-indicator")).to_have_text("63 of 100%")

    def test_reopen_div_text_after_width_change(self):
        rows = "".join(f'<div id="row{i}">Line {i} ' + "abcdefghij lorem ipsum. " * 6 +
                       "</div>" for i in range(150))
        self.open_book(rows + "<p>The end</p>")
        row = self.page.locator("#row49")
        row.evaluate("e => e.scrollIntoView({block: 'start'})")
        expect(row).to_be_in_viewport()
        self.page.wait_for_function("localStorage.local_readerReadingPositions && "
                                    "Object.values(JSON.parse(localStorage.local_readerReadingPositions))"
                                    ".some(p => p.scrollPercentage > 10)")
        self.page.keyboard.press("Control+End")
        self.page.locator("#book-content").wait_for(state="detached")
        self.page.set_viewport_size({"width": 510, "height": 720})
        self.page.locator(".book-info").click()
        # Allow for a small difference in line wrapping, never several screens.
        expect(row).to_be_attached()
        self.page.wait_for_function("document.querySelector('#book-content').scrollTop > 0")
        offset = row.bounding_box()["y"] - self.page.locator("#book-content").bounding_box()["y"]
        self.assertLess(abs(offset), 360, f"saved text is {offset:.0f}px from the viewport top")

    def test_scroll_during_manual_save(self):
        page = self.page
        set_auto_add(page, False)
        self.open_book()
        self.move(41)
        # Hold the real IndexedDB write queue until the user moves again.
        page.evaluate("""() => new Promise(resolve => {
            const request = indexedDB.open('EpubReaderDB');
            request.onsuccess = () => {
                const db = request.result;
                const tx = db.transaction('books', 'readwrite');
                const read = () => {
                    if (!window.releaseWrite) tx.objectStore('books').get('busy').onsuccess = read;
                    resolve();
                };
                tx.oncomplete = () => db.close();
                read();
            };
        })""")
        try:
            page.get_by_title("Add to bookshelf", exact=True).click()
            self.move(69)
            page.wait_for_timeout(800)  # Let the 700ms scroll debounce expire.
        finally:
            page.evaluate("window.releaseWrite = true")
        expect(page.get_by_role("status")).to_have_text("Added to bookshelf")
        page.wait_for_timeout(1250)
        page.reload()
        page.locator(".book-info").click()
        expect(page.locator(".page-indicator")).to_have_text("69 of 100%")

    def test_delete_in_another_tab_then_reimport(self):
        self.open_book()
        self.move(47)
        self.wait_for_save(47)
        other = self.context.new_page()
        other.goto(self.url)
        other.locator(".book-card").hover()
        other.get_by_title("Remove from library").click()
        other.locator(".dialog-button.danger").click()
        expect(self.page.locator("#book-content")).to_have_count(0)
        expect(self.page.locator(".book-card")).to_have_count(0)
        other.locator("#epub-upload").set_input_files(self.book)
        expect(other.locator(".page-indicator")).to_have_text("1 of 100%")
        other.locator("#book-content").evaluate("e => e.scrollTop = .11 * (e.scrollHeight - e.clientHeight)")
        self.wait_for_save(11)
        self.page.locator(".book-info").click()
        expect(self.page.locator(".page-indicator")).to_have_text("11 of 100%")

    def test_switching_to_local_does_not_refetch_remote(self):
        self.open_book()
        remote = self.book.with_name("remote.epub")
        make_book(remote, "Remote", "<p>Online chapter</p>")
        url = "https://example.test/remote.epub"
        requests = []

        def serve(route):
            requests.append(route.request.url)
            route.fulfill(path=remote, content_type="application/epub+zip",
                          headers={"Access-Control-Allow-Origin": "*"})

        page = self.page
        page.route(url, serve)
        page.goto(self.url + "?file=" + url + "&source=https-intercept")
        page.get_by_text("Online chapter").wait_for()
        page.get_by_title("Open Bookshelf").click()
        page.locator(".book-title").filter(has_text="First").click()
        page.get_by_text("Line 0", exact=True).wait_for()
        self.assertEqual(page.url, self.url)
        page.reload()
        expect(page.locator(".book-info")).to_have_count(2)
        self.assertEqual(requests, [url])

    def test_swipes_only_move_the_reading_surface(self):
        self.page.set_viewport_size({"width": 390, "height": 760})
        self.open_book()
        page = self.page
        root = page.locator("#book-content")

        def swipe(target):
            target.evaluate("""el => {
                for (const [type, clientX] of [['touchstart', 300], ['touchend', 75]]) {
                    const event = new Event(type, { bubbles: true });
                    event.touches = event.changedTouches = [{clientX, clientY: 150}];
                    el.dispatchEvent(event);
                }
            }""")

        swipe(page.locator(".font-slider"))
        page.get_by_title("Open Bookshelf").click()
        swipe(page.locator(".book-card"))
        page.keyboard.press("Control+Home")
        page.wait_for_timeout(450)  # Allow a smooth swipe to reveal unintended movement.
        self.assertEqual(root.evaluate("e => e.scrollTop"), 0)
        swipe(root)
        page.wait_for_function("document.querySelector('#book-content').scrollTop > 200")

    def test_closing_idle_tab_preserves_latest_position(self):
        self.open_book()
        self.move(46)
        self.wait_for_save(46)
        other = self.context.new_page()
        other.goto(self.url)
        other.locator(".book-info").click()
        expect(other.locator(".page-indicator")).to_have_text("46 of 100%")
        other.wait_for_timeout(950)  # Settle the restore before the newer scroll.
        self.page.bring_to_front()
        self.move(74)
        self.wait_for_save(74)
        other.bring_to_front()
        other.keyboard.press("Control+End")
        other.locator(".book-info").click()
        expect(other.locator(".page-indicator")).to_have_text("74 of 100%")


if __name__ == "__main__":
    unittest.main()
