"""Run against the Vite reader. Set CHROMIUM_BIN for a system executable."""
import os
import tempfile
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright


def fixture(path, count):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('mimetype', 'application/epub+zip')
        z.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        manifest, spine = [], []
        for i in range(count):
            manifest.append(f'<item id="c{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            text = '<p>Some text on a line in the book.</p>' * (30 + i % 40)
            z.writestr(f'{i}.xhtml', f'<html xmlns="http://www.w3.org/1999/xhtml"><body>'
                       f'<h1>Chapter {i}</h1><a href="{count-2}.xhtml#end">Jump</a>'
                       f'{text}<p id="end">Target {i}</p>{text}</body></html>')
        z.writestr('book.opf', '<package><metadata><title>Test</title></metadata><manifest>'
                   + ''.join(manifest) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    path = Path(tmp) / 'book.epub'
    count = 500
    fixture(path, count)
    firefox = os.getenv('BROWSER') == 'firefox'
    browser = p.firefox.launch() if firefox else p.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
    page = browser.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(os.getenv('READER_URL', 'http://localhost:8080'))
    page.locator('.epub-reader').evaluate("""(reader, bytes) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(bytes)], 'book.epub',
          {type: 'application/epub+zip'}));
      // Loading replaces the reader shell. Observe its parent, and timestamp
      // the mount in the browser rather than including Playwright polling time.
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.chapter-content-host')?.shadowRoot?.querySelector('h1')) return;
        window.firstMountMs = performance.now() - window.start;
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      window.start = performance.now();
      reader.dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer}));
    }""", list(path.read_bytes()))
    chapters = page.locator('.chapter-content-host')
    chapters.first.wait_for(timeout=60000)
    print('First chapter mount (ms)', page.evaluate('window.firstMountMs'))
    page.wait_for_timeout(600)
    if not firefox:
        session = page.context.new_cdp_session(page)
        session.send('HeapProfiler.collectGarbage')
        print('Mounted', chapters.count(), 'Heap', session.send('Runtime.getHeapUsage')['usedSize'])
    assert chapters.count() <= 7
    page.locator('#chapter-0 a').click()
    target = page.locator('#chapter-498 #end')
    target.wait_for(timeout=5000)
    page.wait_for_timeout(400)
    root = page.locator('#book-content')
    def offset(el):
        return el.bounding_box()['y'] - root.bounding_box()['y']
    print('Jump offset', offset(target))
    assert abs(offset(target)) <= 2
    # Force a scroll frame to run before the preceding resize is delivered.
    page.locator('#chapter-497').evaluate("""el => {
        document.querySelector('#book-content').dispatchEvent(new Event('scroll'));
        el.style.paddingTop = '4500px';
    }""")
    page.wait_for_timeout(200)
    print('After resize', offset(target))
    assert abs(offset(target)) <= 2
    page.wait_for_timeout(850)
    page.reload()
    page.locator(".book-info").first.click(timeout=5000)
    target.wait_for(timeout=5000)
    page.wait_for_timeout(400)
    print("Restored offset", offset(target))
    assert abs(offset(target)) <= 2
    # Simulate a dimensionless illustration acquiring height after restoration.
    # Keep the image inside the shadow tree of the *current* chapter.
    def resize_illustration(height):
        target.evaluate("""(passage, height) => {
            const image = passage.getRootNode().getElementById('illustration')
                || document.createElement('img');
            image.id = 'illustration';
            image.style.cssText = 'display:block;width:500px;height:' + height + 'px';
            passage.before(image);
        }""", height)
        page.wait_for_timeout(200)

    resize_illustration(1200)
    assert abs(offset(target)) <= 2, offset(target)
    wrapper = page.locator(".content-wrapper")
    before = wrapper.evaluate("el => el.style.transform")
    page.keyboard.press("Alt+.")
    page.wait_for_timeout(350)
    print("Zoom offset", offset(target))
    assert wrapper.evaluate("el => el.style.transform") != before
    assert abs(offset(target)) <= 2
    resize_illustration(1500)
    assert abs(offset(target)) <= 2, offset(target)
    # A further layout change must not pull the user back after scrolling.
    root.evaluate('el => el.scrollTop += 300')
    page.wait_for_timeout(150)
    assert abs(offset(target) + 300) <= 2
    resize_illustration(1600)
    assert offset(target) < -150
    page.keyboard.press("Alt+,")
    page.wait_for_timeout(350)
    # A late resize above the old anchor must not undo a jump to the start.
    root.evaluate('''el => {
        document.querySelector('#chapter-497').style.paddingTop = '9000px';
        el.scrollTop = 0;
    }''')
    page.locator('#chapter-0 h1').wait_for(timeout=5000)
    assert root.evaluate('el => el.scrollTop') == 0
    assert chapters.count() <= 7
    for i in [*range(1, 12), *range(10, -1, -1)]:
        article = page.locator(f'#chapter-{i}')
        article.evaluate("""el => {
            const root = document.querySelector('#book-content');
            root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top;
        }""")
        article.locator('h1').wait_for(timeout=5000)
        page.wait_for_timeout(100)
        assert abs(offset(article)) <= 2, (i, offset(article))
        assert chapters.count() <= 7

    def toggle_full():
        page.get_by_label('Reader settings', exact=True).first.click()
        page.get_by_role('tab', name='Behavior').click()
        page.get_by_text('Render the entire book').click()
        page.get_by_label('Close settings').click()

    toggle_full()
    page.wait_for_function("document.querySelectorAll('.chapter-content-host').length === 500", timeout=60000)
    toggle_full()
    page.wait_for_function("document.querySelectorAll('.chapter-content-host').length <= 7")
    assert not errors, errors
    print('Continuous scroll and full book checks passed')
    browser.close()
