"""Run after pnpm build, with Python Playwright and Chromium installed."""

import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile


def make_book(path, title="Theme test"):
    with ZipFile(path, "w") as book:
        book.writestr("mimetype", "application/epub+zip")
        book.writestr(
            "META-INF/container.xml",
            """
        <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
        <rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/>
        </rootfiles></container>""",
        )
        book.writestr(
            "book.opf",
            f"""
        <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:title>{title}</dc:title><dc:identifier id="id">theme-test</dc:identifier>
        <dc:language>en</dc:language></metadata>
        <manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="a"/></spine></package>""",
        )
        book.writestr(
            "a.xhtml",
            """
        <html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title></head>
        <body><p style="background:white;color:black">Publisher colours</p>
        <p>Reader colours</p></body></html>""",
        )


def exercise(browser, url, path):
    context = browser.new_context(
        viewport={"width": 360, "height": 640},
        has_touch=True,
        is_mobile=True,
        color_scheme="dark",
    )
    page = context.new_page()
    readback_warnings = []
    page.on("console", lambda msg: readback_warnings.append(msg.text)
            if "willReadFrequently" in msg.text else None)
    page.set_default_timeout(5000)
    page.goto(url)

    def click(label):
        page.get_by_role("button", name=label, exact=True).tap()

    def check(theme, tab=page):
        tab.wait_for_function(
            "id => document.documentElement.dataset.theme === id", arg=theme
        )

    check("dark")
    page.emulate_media(color_scheme="light")
    check("light")
    page.locator("input[type=file]").first.set_input_files(path)
    page.get_by_text("Publisher colours").wait_for()
    click("Reader settings")
    assert page.locator(".theme-option").count() == 4
    other = context.new_page()
    other.goto(url)
    check("dark", other)
    click("Add theme")
    page.locator('input[accept*="json"]').set_input_files("themes/mulberry.json")
    click("Preview")
    check("mulberry")
    check("dark", other)
    click("Cancel")
    check("light")
    click("Add theme")
    page.locator('input[accept*="json"]').set_input_files("themes/mulberry.json")
    click("Install theme")
    check("mulberry", other)
    assert (
        page.get_by_text("Publisher colours").evaluate(
            "el => getComputedStyle(el).backgroundColor"
        )
        == "rgba(0, 0, 0, 0)"
    )
    page.emulate_media(color_scheme="dark")
    check("mulberry")
    data = json.loads(Path("themes/mulberry.json").read_text())
    click("Add theme")
    page.locator("#theme-json").fill(json.dumps(data))
    click("Install theme")
    assert "Already installed" in page.get_by_role("alert").inner_text()
    data["version"] = "1.10.0"
    page.locator("#theme-json").fill(json.dumps(data))
    page.once("dialog", lambda dialog: dialog.dismiss())
    click("Install theme")
    assert page.locator("#theme-json").is_visible()
    page.once("dialog", lambda dialog: dialog.accept())
    click("Install theme")
    page.get_by_text("Mulberry updated.").wait_for()
    with page.expect_download() as download:
        click("Export JSON")
    assert json.loads(download.value.path().read_text()) == data
    other.reload()
    check("mulberry", other)
    assert page.locator(".reader-settings").evaluate(
        "el => el.scrollWidth <= el.clientWidth"
    )
    click("Reset to System")
    check("dark")
    page.locator(".theme-option").filter(has_text="Mulberry").tap()
    check("mulberry")
    page.once("dialog", lambda dialog: dialog.accept())
    click("Remove theme")
    check("dark", other)
    assert page.locator(".theme-option").count() == 4
    click("Add theme")
    page.locator("#theme-json").fill(
        json.dumps(
            {
                "schemaVersion": 1,
                "name": "Low contrast",
                "id": "low",
                "appearance": "light",
                "variables": {"--content-text": "#eee", "--content-bg": "#ddd"},
            }
        )
    )
    click("Preview")
    check("low")
    assert page.locator(".chapter-section").first.evaluate(
        "el => getComputedStyle(el).backgroundColor"
    ) == "rgb(221, 221, 221)"
    assert page.get_by_text("Reader colours").evaluate(
        "el => getComputedStyle(el).color"
    ) == "rgb(238, 238, 238)"
    assert "Low contrast" in page.get_by_role("alert").inner_text()
    click("End preview")
    check("dark")
    page.once("dialog", lambda dialog: dialog.dismiss())
    click("Install theme")
    click("Cancel")
    assert page.locator(".theme-option").count() == 4
    assert not readback_warnings, readback_warnings
    context.close()


def run(test):
    from functools import partial
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread
    from playwright.sync_api import sync_playwright

    firefox = os.getenv("BROWSER") == "firefox"
    handler = partial(SimpleHTTPRequestHandler, directory="dist/firefox" if firefox else "dist/chrome")
    with (
        TemporaryDirectory() as tmp,
        ThreadingHTTPServer(("127.0.0.1", 0), handler) as server,
    ):
        Thread(target=server.serve_forever, daemon=True).start()
        path = Path(tmp) / "test.epub"
        make_book(path)
        with sync_playwright() as pw:
            browser = pw.firefox.launch() if firefox else pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
            test(
                browser, f"http://127.0.0.1:{server.server_port}/reader.html", path
            )
            browser.close()
        server.shutdown()


if __name__ == "__main__":
    run(exercise)
    print("Mobile reader lifecycle passed")
