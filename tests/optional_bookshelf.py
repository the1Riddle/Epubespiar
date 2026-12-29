"""Run against the Vite reader with Chromium or BROWSER=firefox."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote

from playwright.sync_api import expect, sync_playwright
from theme_browser import make_book


def set_auto_add(page, enabled):
    page.get_by_role("button", name="Reader settings").click()
    page.get_by_role("tab", name="Behavior").click()
    switch = page.get_by_role("switch", name="Auto-add to bookshelf")
    expect(switch).to_be_checked(checked=not enabled)
    page.get_by_text("Auto-add to bookshelf", exact=True).click()
    expect(switch).to_be_checked(checked=enabled)
    page.get_by_label("Close settings").click()


def drop(page, data):
    page.locator(".epub-reader").evaluate("""(el, bytes) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([new Uint8Array(bytes)], "dropped.epub", {type: "application/epub+zip"}));
        el.dispatchEvent(new DragEvent("drop", {dataTransfer, bubbles: true, cancelable: true}));
    }""", list(data))


def exercise(browser, folder):
    url = os.getenv("READER_URL", "http://localhost:8080")
    book = folder / "first.epub"
    second = folder / "second.epub"
    make_book(book, "First", "".join(f"<p>Line {i}</p>" for i in range(250)))
    make_book(second, "Second")
    context = browser.new_context()
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(10000)
    page.goto(url)
    add = page.get_by_role("button", name="Add to bookshelf", exact=True)
    shelf = page.get_by_title("Open Bookshelf")
    titles = page.locator(".book-title")
    root = page.locator("#book-content")
    picker = page.locator("#epub-upload")

    # Users must be able to opt out before opening their first book.
    expect(add).to_have_count(0)
    set_auto_add(page, False)
    expect(add).to_have_count(0)
    page.reload()
    drop(page, second.read_bytes())
    expect(add).to_be_visible()
    page.keyboard.press("Control+End")
    root.wait_for(state="detached")
    expect(titles).to_have_count(0)
    picker.set_input_files(book)
    expect(add).to_be_visible()
    page.get_by_text("Line 249", exact=True).wait_for()
    # Text can be mounted a frame before the reader measures its scroll range.
    expect(page.locator(".page-indicator")).to_have_text("1 of 100%")
    page.wait_for_function("""() => {
        const root = document.querySelector('#book-content');
        return root.scrollHeight > root.clientHeight;
    }""")
    root.evaluate("el => el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.46")
    expect(page.locator(".page-indicator")).to_have_text("46 of 100%")
    before = root.evaluate("el => el.scrollTop")
    original = root.element_handle()

    # Failed replacements must leave the current preview and renderer intact.
    drop(page, b"broken EPUB")
    expect(page.get_by_role("status")).to_contain_text("central directory")
    assert original.evaluate("el => el === document.querySelector('#book-content')")
    assert root.evaluate("el => el.scrollTop") == before

    # Changing the preference in another tab must not silently save this book.
    other = context.new_page()
    other.goto(url)
    set_auto_add(other, True)
    expect(add).to_have_count(0)
    set_auto_add(other, False)
    expect(add).to_be_visible()
    assert page.evaluate("!localStorage.local_readerReadingPositions && !localStorage['reader-has-imported']")
    shelf.click()
    expect(page.locator(".bookshelf-container")).to_be_visible()
    expect(titles).to_have_count(0)
    page.keyboard.press("Control+Home")

    # Preview the same file at a different position in a second tab.
    other.locator("#epub-upload").set_input_files(book)
    other_add = other.get_by_title("Add to bookshelf", exact=True)
    expect(other_add).to_be_visible()
    expect(other.locator(".page-indicator")).to_have_text("1 of 100%")

    # Simulate a tab that misses the library broadcast and still offers Save.
    stale = context.new_page()
    stale.add_init_script("window.BroadcastChannel = undefined")
    stale.goto(url)
    stale.locator("#epub-upload").set_input_files(book)
    expect(stale.locator(".page-indicator")).to_have_text("1 of 100%")

    # A failed write keeps the preview open and retryable.
    page.evaluate("""() => {
        const insert = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function(...args) {
            IDBObjectStore.prototype.add = insert;
            throw new DOMException('Test quota', 'QuotaExceededError');
        };
    }""")
    add.click()
    expect(page.get_by_role("status")).to_contain_text("Could not add")
    expect(add).to_be_enabled()
    add.evaluate("button => { button.click(); button.click(); }")
    expect(add).to_have_count(0)
    expect(page.get_by_role("status")).to_have_text("Added to bookshelf")
    assert original.evaluate("el => el === document.querySelector('#book-content')")
    assert root.evaluate("el => el.scrollTop") == before
    page.wait_for_function("""() => Object.values(JSON.parse(localStorage.local_readerReadingPositions || '{}'))
        .some(p => p.scrollPercentage === 46)""")
    # Another tab's save must hide the button without adopting its scroll offset.
    expect(other_add).to_have_count(0)
    expect(other.locator(".page-indicator")).to_have_text("1 of 100%")
    other.keyboard.press("Control+End")
    other.locator("#book-content").wait_for(state="detached")
    expect(other.locator(".book-title")).to_have_text(["First"])

    stale.get_by_title("Add to bookshelf", exact=True).click()
    expect(stale.get_by_role("status")).to_contain_text("already on the bookshelf")
    expect(stale.get_by_title("Add to bookshelf", exact=True)).to_have_count(0)
    stale.close()

    # Also exercise the saved path, where remounting would overwrite the bookmark.
    drop(page, b"broken EPUB")
    expect(page.get_by_role("status")).to_contain_text("central directory")
    assert original.evaluate("el => el === document.querySelector('#book-content')")
    assert root.evaluate("el => el.scrollTop") == before
    page.reload()
    expect(titles).to_have_text(["First"])
    page.locator(".book-info").click()
    expect(page.locator(".page-indicator")).to_have_text("46 of 100%")
    assert abs(root.evaluate("el => el.scrollTop") - before) <= 2
    expect(add).to_have_count(0)

    # Explicit imports while reading still save without interrupting the book.
    shelf.click()
    page.locator(".file-input-hidden").set_input_files(second)
    expect(titles).to_have_text(["First", "Second"])
    page.locator(".collection-item").filter(has_text="Recently Opened").click()
    expect(titles).to_have_text(["First"])
    page.keyboard.press("Control+Home")
    page.keyboard.press("Control+End")
    root.wait_for(state="detached")
    picker.set_input_files(book)
    expect(page.locator(".page-indicator")).to_have_text("46 of 100%")
    expect(add).to_have_count(0)
    shelf.click()
    expect(titles).to_have_count(2)

    # Importing the same preview through the shelf also saves it in place.
    page.keyboard.press("Control+Home")
    page.keyboard.press("Control+End")
    root.wait_for(state="detached")
    third = folder / "third.epub"
    make_book(third, "Third")
    picker.set_input_files(third)
    expect(add).to_be_visible()
    shelf.click()
    page.locator(".file-input-hidden").set_input_files(third)
    expect(add).to_have_count(0)
    expect(titles).to_have_count(3)
    assert not errors, errors
    context.close()


def moved_source(browser, folder):
    for manual in (False, True):
        book = folder / "moved.epub"
        make_book(book, "Moved book", "<p>Original content</p>")
        page = browser.new_page()
        page.goto(os.getenv("READER_URL", "http://localhost:8080"))
        if manual:
            set_auto_add(page, False)
        page.locator("#epub-upload").set_input_files(book)
        page.get_by_text("Original content").wait_for()
        book.unlink()
        if manual:
            page.get_by_title("Add to bookshelf", exact=True).click()
            expect(page.get_by_role("status")).to_have_text("Added to bookshelf")
        page.reload()
        page.locator(".book-info").click()
        expect(page.get_by_text("Original content")).to_be_visible()
        page.close()


def retry_position(browser, folder):
    page = browser.new_page()
    page.goto(os.getenv("READER_URL", "http://localhost:8080"))
    set_auto_add(page, False)
    page.locator("#epub-upload").set_input_files(folder / "first.epub")
    progress = page.locator(".page-indicator")
    expect(progress).to_have_text("1 of 100%")
    page.wait_for_function("document.querySelector('#book-content').scrollHeight > 3000")
    page.locator("#book-content").evaluate("el => el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.46")
    expect(progress).to_have_text("46 of 100%")
    page.evaluate("""() => {
        const write = Storage.prototype.setItem;
        window.restoreWrites = () => { Storage.prototype.setItem = write; };
        Storage.prototype.setItem = function(key, value) {
            if (key === 'local_readerReadingPositions') throw new DOMException('Test quota', 'QuotaExceededError');
            return write.call(this, key, value);
        };
    }""")
    add = page.get_by_title("Add to bookshelf", exact=True)
    add.click()
    expect(page.get_by_role("alert")).to_contain_text("reading position")
    expect(page.get_by_text("Added to bookshelf", exact=True)).to_have_count(0)
    expect(add).to_have_count(0)
    assert page.evaluate("!localStorage.local_readerReadingPositions")
    page.evaluate("window.restoreWrites()")
    page.get_by_role("button", name="Retry", exact=True).click()
    expect(page.get_by_role("alert")).to_have_count(0)
    page.reload()
    expect(page.locator(".book-title")).to_have_text(["First"])
    page.locator(".book-info").click()
    expect(progress).to_have_text("46 of 100%")
    page.close()


def online_preview(browser, folder):
    url = os.getenv("READER_URL", "http://localhost:8080")
    book = folder / "online.epub"
    make_book(book, "Online preview")
    page = browser.new_page(viewport={"width": 375, "height": 760})
    page.goto(url)
    set_auto_add(page, False)
    source = "https://example.test/online.epub?test=1"
    page.route(source, lambda route: route.fulfill(
        body=book.read_bytes(), content_type="application/epub+zip",
        headers={"Access-Control-Allow-Origin": "*"}))
    page.goto(f"{url}/?file={quote(source, safe='')}&source=https-intercept")
    add = page.get_by_title("Add to bookshelf", exact=True)
    for width in (375, 516):
        page.set_viewport_size({"width": width, "height": 760})
        expect(add).to_be_in_viewport(ratio=1)
        expect(page.get_by_title("Reader settings")).to_be_in_viewport(ratio=1)
        expect(page.get_by_title("Download EPUB")).to_be_in_viewport(ratio=1)
    assert page.evaluate("!localStorage.epub_reader_collections && !localStorage['reader-has-imported']")
    add.click()
    expect(add).to_have_count(0)
    page.get_by_title("Open Bookshelf").click()
    expect(page.locator(".book-title")).to_have_text(["Online preview"])
    assert page.evaluate("""JSON.parse(localStorage.epub_reader_collections)
        .find(c => c.name === 'Online Books').bookIds.length === 1""")
    page.close()


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = (pw.firefox.launch() if os.getenv("BROWSER") == "firefox"
                   else pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN")))
        exercise(browser, Path(tmp))
        moved_source(browser, Path(tmp))
        retry_position(browser, Path(tmp))
        online_preview(browser, Path(tmp))
        print("Temporary reading, manual saving, explicit imports and online previews passed")
        browser.close()
