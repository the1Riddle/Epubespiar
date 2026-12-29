"""Check download eligibility in installed Firefox and in the Vite reader UI."""
import json
import shutil
import ssl
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlsplit, parse_qs

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as conditions
from selenium.webdriver.support.ui import WebDriverWait

from browser_smoke import write_epub
from theme_browser import make_book


def main():
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        source = root / "input.epub"
        write_epub(source)
        original = source.read_bytes()
        preview = root / "preview.epub"
        make_book(preview, "Temporary download")
        preview_bytes = preview.read_bytes()
        requests = []
        seen = []
        release = {path: threading.Event() for path in ("/single.epub", "/fast.epub", "/intercept.epub")}

        class Source(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html")
                    self.end_headers()
                    for name in ("notes.epub.txt", "single.epub", "fast.epub", "intercept.epub"):
                        self.wfile.write(f'<a href="/{name}">{name}</a>'.encode())
                    return
                if self.path == "/notes.epub.txt":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Disposition", 'attachment; filename="notes.epub.txt"')
                    self.end_headers()
                    self.wfile.write(b"plain text")
                    return
                if self.path in release:
                    first = self.path not in seen
                    seen.append(self.path)
                    if not first and self.path == "/single.epub":
                        self.send_error(410)
                        return
                    self.send_response(200)
                    self.send_header("Content-Type", "application/epub+zip")
                    self.send_header("Content-Disposition", f'attachment; filename="{self.path[1:]}"')
                    self.send_header("Content-Length", str(len(preview_bytes)))
                    self.end_headers()
                    self.wfile.write(preview_bytes[:128])
                    # Control which transfer finishes first without a timing race.
                    if first != (self.path == "/fast.epub"):
                        self.wfile.flush()
                        release[self.path].wait(30)
                    self.wfile.write(preview_bytes[128:])
                    return
                if self.path != "/example.php":
                    self.send_error(404)
                    return
                requests.append(self.path)
                if len(requests) > 1:
                    self.send_error(410)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/epub+zip")
                self.send_header("Content-Length", str(len(original)))
                self.end_headers()
                self.wfile.write(original)

        server = ThreadingHTTPServer(("127.0.0.1", 0), Source)
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-subj", "/CN=localhost", "-days", "1", "-keyout", str(root / "key"),
                        "-out", str(root / "cert")], stderr=subprocess.DEVNULL, check=True)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(root / "cert", root / "key")
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        package = Path("dist/firefox")
        addon_id = json.loads((package / "manifest.json").read_text())["browser_specific_settings"]["gecko"]["id"]
        uuid = "deadbeef-307e-403b-9c8a-f7fa96e40e20"
        archive = shutil.make_archive(str(root / "reader"), "zip", package)
        options = webdriver.FirefoxOptions()
        options.add_argument("-headless")
        options.accept_insecure_certs = True
        options.set_preference("extensions.webextensions.uuids", json.dumps({addon_id: uuid}))
        options.set_preference("browser.download.folderList", 2)
        options.set_preference("browser.download.dir", str(root))
        options.set_preference("browser.download.useDownloadDir", True)
        options.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/epub+zip,text/plain")
        output = root / "Security fixture.epub"
        # WebDriver requires explicit test-session access to extension pages.
        service = Service(service_args=["--allow-system-access"])
        with server, webdriver.Firefox(options=options, service=service) as driver:
            wait = WebDriverWait(driver, 30)
            driver.install_addon(archive, temporary=True)
            url = f"https://localhost:{server.server_port}/example.php"
            driver.get(f"moz-extension://{uuid}/reader.html?file={quote(url, safe='')}&source=https-intercept")
            save = (By.CSS_SELECTOR, ".download-book-button")

            def verify_save():
                try:
                    wait.until(conditions.element_to_be_clickable(save)).click()
                except Exception:
                    print("Reader state:", driver.current_url, driver.find_element(By.TAG_NAME, "body").text[:1500])
                    raise
                wait.until(lambda _: output.exists() and output.read_bytes() == original)
                output.unlink()

            wait.until(conditions.element_to_be_clickable(save))
            book_id = driver.execute_script("""
              const key = 'epub_reader_collections';
              const collections = JSON.parse(localStorage.getItem(key));
              const [id] = collections.find(c => c.name === 'Online Books').bookIds;
              collections.push({id:'test-custom', name:'My shelf', bookIds:[id]});
              localStorage.setItem(key, JSON.stringify(collections));
              return id;
            """)
            assert book_id
            # Reopen from IndexedDB before exporting. The server rejects repeat requests.
            driver.find_element(By.CSS_SELECTOR, '[aria-label="Open Bookshelf"]').click()
            wait.until(conditions.element_to_be_clickable((By.CSS_SELECTOR, ".book-info"))).click()
            # Wait for the previous reader to close before using the new toolbar.
            wait.until(conditions.invisibility_of_element_located((By.CSS_SELECTOR, ".bookshelf-backdrop")))
            verify_save()
            wait.until(lambda d: d.execute_script("""
              const collections = JSON.parse(localStorage.getItem('epub_reader_collections'));
              return !collections.find(c => c.name === 'Online Books').bookIds.includes(arguments[0])
                && collections.find(c => c.id === 'test-custom').bookIds.includes(arguments[0]);
            """, book_id))
            assert len(requests) == 1, requests
            # Reopen the very same stored book, in the same reader tab.
            driver.find_element(By.CSS_SELECTOR, '[aria-label="Open Bookshelf"]').click()
            wait.until(conditions.element_to_be_clickable((By.CSS_SELECTOR, ".book-info"))).click()
            wait.until(lambda d: not d.find_elements(*save))
            wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".chapter-content-host")))

            # Exercise the real background listener and verify its reader handoff.
            driver.execute_async_script("""browser.storage.local.set({
              interceptDownloads: true, readerUiSettings: {autoAddToBookshelf: false}
            }).then(arguments[0])""")
            before = set(driver.window_handles)
            driver.get(f"https://localhost:{server.server_port}/")
            original_tab = driver.current_window_handle

            def intercept(name):
                driver.find_element(By.LINK_TEXT, name).click()
                handle = wait.until(lambda d: next(iter(set(d.window_handles) - before), None))
                driver.switch_to.window(handle)

            def return_to_source():
                driver.close()
                driver.switch_to.window(original_tab)

            driver.find_element(By.LINK_TEXT, "notes.epub.txt").click()
            text_file = root / "notes.epub.txt"
            wait.until(lambda _: text_file.exists() and text_file.read_bytes() == b"plain text")
            assert set(driver.window_handles) == before

            # A failed second request must not cost the user the original file.
            intercept("single.epub")
            wait.until(conditions.text_to_be_present_in_element((By.TAG_NAME, "body"), "410"))
            release["/single.epub"].set()
            single = root / "single.epub"
            wait.until(lambda _: single.exists() and single.read_bytes() == preview_bytes)
            assert seen.count("/single.epub") == 2
            return_to_source()
            print("PASS: unrelated text and one-use EPUB downloads preserved")

            intercept("fast.epub")
            fast = root / "fast.epub"
            wait.until(lambda _: fast.exists() and fast.read_bytes() == preview_bytes)
            release["/fast.epub"].set()
            wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".chapter-content-host")))
            wait.until(lambda d: not d.find_elements(*save))
            return_to_source()
            print("PASS: already completed original is kept without a duplicate export action")

            intercept("intercept.epub")
            wait.until(conditions.element_to_be_clickable(save))
            wait.until(lambda d: d.execute_async_script("""
              browser.downloads.search({}).then(items =>
                arguments[0](!items.some(item => item.url.endsWith('/intercept.epub'))))
            """))
            release["/intercept.epub"].set()
            assert not (root / "intercept.epub").exists()
            assert parse_qs(urlsplit(driver.current_url).query)["source"] == ["https-intercept"]
            add = (By.CSS_SELECTOR, '[aria-label="Add to bookshelf"]')
            wait.until(conditions.element_to_be_clickable(add))
            driver.find_element(*save).click()
            downloaded = root / "intercept.epub"
            wait.until(lambda _: downloaded.exists() and downloaded.read_bytes() == preview_bytes)
            assert driver.execute_script("""
              return !Object.keys(localStorage).some(k => k.startsWith('epub_pending_download:'))
                && !JSON.parse(localStorage.epub_reader_collections)
                    .find(c => c.name === 'Online Books').bookIds.length;
            """)
            driver.find_element(By.CSS_SELECTOR, '[aria-label="Open Bookshelf"]').click()
            wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".book-title")))
            assert [b.text for b in driver.find_elements(By.CSS_SELECTOR, ".book-title")] == ["Security fixture"]
            print("PASS: temporary interception downloads original bytes without adding a book")

            # Saving a completed download should never put it back in Online Books.
            driver.find_element(By.CSS_SELECTOR, '.bookshelf-header [title="Close"]').click()
            wait.until(conditions.invisibility_of_element_located((By.CSS_SELECTOR, ".bookshelf-backdrop")))
            driver.find_element(*add).click()
            wait.until(conditions.text_to_be_present_in_element((By.CSS_SELECTOR, '[role="status"]'), "Added to bookshelf"))
            assert driver.execute_script("""
              return !JSON.parse(localStorage.epub_reader_collections)
                .find(c => c.name === 'Online Books').bookIds.length;
            """)
            driver.get(f"moz-extension://{uuid}/reader.html")
            title = (By.XPATH, "//*[contains(@class,'book-title') and normalize-space()='Temporary download']")
            wait.until(conditions.element_to_be_clickable(title)).click()
            wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".chapter-content-host")))
            assert not driver.find_elements(*save)
            assert not driver.find_elements(*add)
            print("PASS: exported preview stays out of Online Books after saving and reopening")

            driver.get("http://localhost:8080/")
            wait.until(conditions.presence_of_element_located((By.CSS_SELECTOR, "input[type=file]"))).send_keys(str(source))
            wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".chapter-content-host")))
            hosts = wait.until(lambda d: d.find_elements(By.CSS_SELECTOR, ".chapter-content-host")
                               if len(d.find_elements(By.CSS_SELECTOR, ".chapter-content-host")) == 2 else False)
            paragraph = hosts[1].shadow_root.find_element(By.CSS_SELECTOR, "section#example p")
            assert paragraph.is_displayed() and paragraph.text == "Visible chapter text."
            assert not driver.find_elements(*save), "Picker-opened book offered a download"
            print("PASS: intercepted HTTPS book can be saved; exported and picker books have no download")


if __name__ == "__main__":
    main()
