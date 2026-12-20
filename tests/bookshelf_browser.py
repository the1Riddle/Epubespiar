"""Run after pnpm build. Uses the same Playwright setup as theme_browser.py."""

from playwright.sync_api import expect
from theme_browser import make_book, run


def exercise(browser, url, path):
    context = browser.new_context()
    page = context.new_page()
    page.add_init_script("""
        window.shelfReads = window.canvasReads = 0;
        const all = IDBObjectStore.prototype.getAll;
        IDBObjectStore.prototype.getAll = function(...args) {
            if (this.name === 'books') window.shelfReads++;
            return all.apply(this, args);
        };
        const pixels = CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData = function(...args) {
            window.canvasReads++;
            return pixels.apply(this, args);
        };
    """)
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
    second = path.with_name("second.epub")
    make_book(second, "Second book")
    page.locator(".file-input-hidden").set_input_files(second)
    for tab in [page, other]:
        expect(tab.locator(".book-title")).to_have_text(["Second book", "Theme test"])
    page.locator(".book-card").first.hover()
    page.get_by_title("Remove from library").first.click()
    page.locator(".dialog-button.danger").click()
    for tab in [page, other]:
        expect(tab.locator(".book-title")).to_have_text(["Theme test"])
    page.reload()
    expect(titles).to_have_text(["Theme test"])
    context.close()


if __name__ == "__main__":
    run(exercise)
    print("Bookshelf import, order, cross-tab deletion and toggle checks passed")
