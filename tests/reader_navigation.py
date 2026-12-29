"""Run with the Vite reader or a served build, optionally with BROWSER=firefox."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def write_book(path):
    # Two top-level entries, six spine documents and deep links in the first.
    # A fallback based only on root entries would discard this navigation tree.
    with ZipFile(path, "w") as book:
        book.writestr("mimetype", "application/epub+zip")
        book.writestr("META-INF/container.xml", '<container><rootfile full-path="book.opf"/></container>')
        items = "".join(f'<item id="s{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>'
                        for i in range(6))
        spine = "".join(f'<itemref idref="s{i}"/>' for i in range(6))
        book.writestr("book.opf", f"""<package><metadata><title>Sections</title></metadata>
            <manifest>{items}<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml"
            properties="nav"/></manifest><spine>{spine}</spine></package>""")
        links = "".join(f'<li><a href="{i}.xhtml">Chapter {i}</a></li>' for i in range(1, 6))
        book.writestr("nav.xhtml", f"""<html xmlns="http://www.w3.org/1999/xhtml">
          <body><nav id="toc"><ol>
            <li><a href="0.xhtml#start">Book</a><ol>
              <li><a href="0.xhtml#part">Part</a><ol>
                <li><a href="0.xhtml#deep%2Dlink%25">Deep link</a></li>
              </ol></li>
              <li><span>Group</span><ol>{links}</ol></li>
            </ol></li>
            <li><a href="0.xhtml#end">Appendix</a></li>
          </ol></nav></body></html>""")
        text = "<p>Section text</p>" * 50
        for i in range(6):
            ids = ["start", "part", "deep-link%", "end"] if i == 0 else [f"s{i}"]
            body = "".join(f'<h1 id="{target}">{target}</h1>{text}' for target in ids)
            book.writestr(f"{i}.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><body>{body}</body></html>')


def exercise(browser, path, inline):
    page = browser.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    if not inline:
        page.add_init_script("localStorage.local_readerUiSettings = JSON.stringify({showInlineControls:false})")
    page.goto(os.getenv("READER_URL", "http://localhost:8080"))
    page.locator("#epub-upload").set_input_files(path)
    page.locator("#start").wait_for()
    if inline:
        zoom = page.locator(".middle-toolbar select")
        for percent in [90, 80, 70, 60, 50]:
            page.keyboard.press("Alt+,")
            expect(zoom).to_have_value(str(percent))
        zoom.select_option("125")
        page.keyboard.press("Alt+.")
        expect(zoom).to_have_value("135")
    else:
        expect(page.locator(".chapter-title")).to_have_text("Book")
        for _ in range(14):
            page.keyboard.press("Tab")
            assert not page.evaluate("!!document.activeElement.closest('.sidebar')")
        page.keyboard.press("Control+[")
        active = page.locator(".toc-link.active")
        expect(active).to_have_text("Book")

        def jump(label, target):
            page.get_by_title(label, exact=True).first.click()
            expect(page.locator(target)).to_be_in_viewport()
            # Let the scroll event from the jump reach the active-chapter handler.
            page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
            expect(active).to_have_text(label)

        jump("Part", "#part")
        jump("Deep link", '[id="deep-link%"]')
        before = page.locator("#book-content").evaluate("e => e.scrollTop")
        page.get_by_title("Group", exact=True).click()
        expect(page.get_by_title("Chapter 1", exact=True)).to_be_visible()
        assert page.locator("#book-content").evaluate("e => e.scrollTop") == before
        jump("Chapter 1", "#s1")
        jump("Appendix", "#end")
        page.keyboard.press("Control+[")
        expect(page.locator(".sidebar.open")).to_have_count(0)
        page.wait_for_function("!document.activeElement.closest('.sidebar')")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        path = Path(tmp) / "sections.epub"
        write_book(path)
        with (pw.firefox if os.getenv("BROWSER") == "firefox" else pw.chromium).launch() as browser:
            for inline in [False, True]:
                exercise(browser, path, inline)
        print("Nested TOC, fragment highlighting, keyboard focus, title and zoom checks passed")
