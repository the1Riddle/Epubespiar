"""Run after pnpm build. Uses the same Playwright setup as theme_browser.py."""

from playwright.sync_api import expect
from theme_browser import make_book, run


def exercise(browser, url, path):
    context = browser.new_context()
    page = context.new_page()
    page.add_init_script("""
        window.shelfReads = window.canvasReads = 0;
        for (const method of ['getAll', 'openCursor']) {
            const read = IDBObjectStore.prototype[method];
            IDBObjectStore.prototype[method] = function(...args) {
                if (this.name === 'books') window.shelfReads++;
                return read.apply(this, args);
            };
        }
        const pixels = CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData = function(...args) {
            window.canvasReads++;
            return pixels.apply(this, args);
        };
    """)
    make_book(path, paragraphs="".join(f"<p>Line {i}</p>" for i in range(220)))
    page.goto(url)
    page.locator('input[type=file]').first.set_input_files(path)
    page.get_by_text("Publisher colours").wait_for()
    toggle = page.get_by_title("Open Bookshelf")
    titles = page.locator(".book-title")
    before = page.evaluate("shelfReads")
    toggle.click()
    expect(titles).to_have_text(["Theme test"])
    # The open drawer covers the toolbar, so dispatch the same command directly.
    toggle.evaluate("btn => btn.click()")
    page.locator(".bookshelf-container").wait_for(state="detached")
    toggle.click()
    expect(titles).to_have_text(["Theme test"])
    assert page.evaluate("shelfReads") == before
    assert page.evaluate("canvasReads") == 0

    other = context.new_page()
    other.goto(url)
    expect(other.locator(".book-title")).to_have_text(["Theme test"])

    # A new collection must never be silently hidden by the system collection.
    page.locator(".new-collection-button").click()
    name = page.locator(".collection-name-input")
    name.fill(" Online Books ")
    name.press("Enter")
    expect(page.get_by_role("alert")).to_contain_text("reserved")
    expect(page.locator(".collection-item").filter(has_text="Online Books")).to_have_count(0)
    name.fill("Travel")
    name.press("Enter")
    page.get_by_text("All Books", exact=True).click()
    page.locator(".book-card").hover()
    page.get_by_title("Add to collection").click()
    expect(page.locator(".collection-selection-item").filter(has_text="Travel")).to_be_visible()
    page.get_by_role("button", name="Done", exact=True).click()

    # Opening a shelf while a bookmark is pending must still show the final
    # percentage. An already open shelf in a second tab updates in place.
    page.keyboard.press("Control+Home")
    page.locator(".bookshelf-container").wait_for(state="detached")
    page.locator("#book-content").evaluate("e => e.scrollTop = (e.scrollHeight - e.clientHeight) * .83")
    expect(page.locator(".page-indicator")).to_have_text("83 of 100%")
    toggle.click()
    for tab in [page, other]:
        expect(tab.locator(".book-card .progress-text")).to_have_text("83%")
        assert tab.locator(".book-card .progress-bar").evaluate("bar => bar.style.width") == "83%"
    assert page.evaluate("shelfReads") == before

    second = path.with_name("second.epub")
    make_book(second, "Second book")
    page.locator(".file-input-hidden").set_input_files(second)
    for tab in [page, other]:
        expect(tab.locator(".book-title")).to_have_text(["Theme test", "Second book"])
    # An import while reading stays unread until explicitly opened.
    recent = page.locator(".collection-item").filter(has_text="Recently Opened")
    recent.click()
    expect(titles).to_have_text(["Theme test"])
    page.get_by_text("All Books", exact=True).click()
    page.locator(".book-card").last.hover()
    page.get_by_title("Remove from library").last.click()
    page.locator(".dialog-button.danger").click()
    for tab in [page, other]:
        expect(tab.locator(".book-title")).to_have_text(["Theme test"])
    # Reload before the bookmark transaction can run. The checkpoint should
    # still reach the card before the reader has reopened the book.
    page.keyboard.press("Control+Home")
    page.locator(".bookshelf-container").wait_for(state="detached")
    other.evaluate("""() => new Promise(ready => {
        navigator.locks.request('readerReadingPositions', () => new Promise(release => {
            window.release = release;
            ready();
        }));
    })""")
    try:
        page.locator("#book-content").evaluate("e => e.scrollTop = (e.scrollHeight - e.clientHeight) * .74")
        expect(page.locator(".page-indicator")).to_have_text("74 of 100%")
        page.reload()
        expect(page.locator(".book-card .progress-text")).to_have_text("74%")
    finally:
        other.evaluate("window.release()")
    expect(titles).to_have_text(["Theme test"])
    # All visits predate the old seven-day cutoff. Unread entries stay in All Books.
    page.evaluate("""() => new Promise((resolve, reject) => {
        const request = indexedDB.open("EpubReaderDB");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction("books", "readwrite");
            const books = tx.objectStore("books");
            books.clear();
            books.put({id: "unread", title: "Unread", lastOpened: null});
            for (let i = 0; i < 20; i++) {
                books.put({id: String(i), title: "Visit " + i,
                    lastOpened: new Date(Date.now() - (90 + i) * 86400000).toISOString()});
            }
            tx.oncomplete = () => {db.close(); resolve()};
            tx.onabort = () => reject(tx.error);
        };
    })""")
    page.reload()
    recent.click()
    for width, limit in [(1366, 14), (390, 4), (1023, 4), (1024, 14)]:
        page.set_viewport_size({"width": width, "height": 800})
        expect(titles).to_have_text([f"Visit {i}" for i in range(limit)])
        if width < 1024:
            page.locator(".collections-toggle-mobile").click()
        expect(recent.locator(".collection-count")).to_have_text(str(limit))
        if width < 1024:
            recent.click()
    page.get_by_text("All Books", exact=True).click()
    expect(titles).to_have_count(21)
    expect(titles.last).to_have_text("Unread")
    context.close()


if __name__ == "__main__":
    run(exercise)
    print("Bookshelf import, order, cross-tab deletion and toggle checks passed")
