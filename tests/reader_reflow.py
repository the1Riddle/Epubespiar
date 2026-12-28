"""Run with the Vite reader or set READER_URL to a served production reader.

    python tests/reader_reflow.py
    BROWSER=firefox python tests/reader_reflow.py
"""
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from installed_position import write_book
from theme_browser import make_book


class ReaderReflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.firefox = os.environ.get("BROWSER") == "firefox"
        cls.browser = (pw.firefox.launch() if cls.firefox else
                       pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN")))
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "reflow.epub"

    def open_book(self, **options):
        page = self.browser.new_page(**options)
        self.addCleanup(page.close)
        page.goto(os.getenv("READER_URL", "http://localhost:8080"))
        page.locator(".hidden-input").set_input_files(self.path)
        page.locator("#chapter-0 .chapter-content-host").wait_for()
        return page

    def jump_during_image_resize(self, action):
        write_book(self.path, sized=False)
        page = self.open_book(viewport={"width": 1280, "height": 800})
        page.get_by_text("Jump to illustrated passage", exact=True).click()
        passage = page.locator("#chapter-24 #passage")
        expect(passage).to_be_in_viewport()
        image = page.locator("#chapter-23 img")
        image.evaluate("image => image.decode()")
        root = page.locator("#book-content")
        self.assertGreater(root.evaluate("el => el.scrollTop"), 1200)

        # The old passage moves in the very frame that we leave it.
        image.evaluate("""async (image, action) => {
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
            await frame();
            await frame();
            image.style.height = (image.offsetHeight + 1200) + 'px';
            if (action === 'start') document.querySelector('#book-content').scrollTop = 0;
            else if (action === 'within') document.querySelector('#book-content').scrollTop += 250;
            else if (action === 'toc') document.querySelectorAll('.toc-link')[6].click();
            else document.querySelector('#chapter-6').scrollIntoView({block: 'start'});
            await frame();
            await frame();
        }""", action)
        return page

    def test_jump_to_start_during_image_resize(self):
        page = self.jump_during_image_resize('start')
        expect(page.locator("#chapter-0 h1")).to_be_in_viewport()
        self.assertEqual(page.locator('#book-content').evaluate("el => el.scrollTop"), 0)

    def test_scroll_within_chapter_during_image_resize(self):
        page = self.jump_during_image_resize('within')
        offset = page.locator('#chapter-24 #passage').evaluate('''el =>
            el.getBoundingClientRect().top -
            document.querySelector('#book-content').getBoundingClientRect().top''')
        self.assertAlmostEqual(offset, -250, delta=2)

    def test_jump_to_chapter_during_image_resize(self):
        for action in ('scroll', 'toc'):
            with self.subTest(action=action):
                page = self.jump_during_image_resize(action)
                chapter = page.locator('#chapter-6')
                chapter.locator('img').evaluate('img => img.decode()')
                # Wait for the virtual window to fill above the destination.
                page.locator('#chapter-5 h1').wait_for()
                offset = chapter.evaluate("""async el => {
                    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
                    return el.getBoundingClientRect().top -
                        document.querySelector('#book-content').getBoundingClientRect().top;
                }""")
                self.assertLessEqual(abs(offset), 2)
                expect(chapter.locator('h1')).to_be_in_viewport()

    def test_zoom_keeps_mobile_text_visible(self):
        make_book(self.path)
        with ZipFile(self.path) as source:
            files = {name: source.read(name) for name in source.namelist()}
        words = "There is a passage to read on this page of our book. " * 30
        files["a.xhtml"] = ('<html xmlns="http://www.w3.org/1999/xhtml">'
                            f'<body><p>{words}</p></body></html>')
        with ZipFile(self.path, "w") as book:
            for name, data in files.items():
                book.writestr(name, data)

        page = self.open_book(viewport={"width": 360, "height": 740}, has_touch=True,
                              is_mobile=not self.firefox, device_scale_factor=2)
        paragraph = page.locator("#chapter-0 p")
        for zoom in (100, 125, 150):
            if zoom != 100:
                page.get_by_role("button", name="Reader settings", exact=True).tap()
                page.get_by_role("tab", name="Typography").tap()
                page.get_by_role("button", name=f"{zoom}%", exact=True).tap()
                page.get_by_label("Close settings").tap()
            for width in (360, 320, 430):
                with self.subTest(width=width, zoom=zoom):
                    page.set_viewport_size({"width": width, "height": 740})
                    # The reader clips overflow, so measure the actual text.
                    scale, left, right = paragraph.evaluate("""p => {
                        const root = document.querySelector('#book-content');
                        const wrapper = root.querySelector('.content-wrapper');
                        const zoom = new DOMMatrix(getComputedStyle(wrapper).transform).a;
                        const start = root.getBoundingClientRect().left + root.clientLeft;
                        const range = document.createRange();
                        range.selectNodeContents(p);
                        const text = range.getBoundingClientRect();
                        return [zoom, text.left - start, start + root.clientWidth - text.right];
                    }""")
                    self.assertAlmostEqual(scale, zoom / 100)
                    self.assertGreaterEqual(min(left, right), -1, (left, right))


if __name__ == "__main__":
    unittest.main()
