"""Compare the legacy scroll range and SVG artwork on both rendering paths."""
import json
from zipfile import ZipFile

from theme_browser import run


def exercise(browser, url, path):
    with ZipFile(path) as source:
        files = {name: source.read(name) for name in source.namelist()}
    body = ''.join(f'<p>Line {i}</p>' for i in range(40)) + """
        <svg xmlns="http://www.w3.org/2000/svg" width="120" height="60">
          <defs>
            <linearGradient id="blue"><stop offset="0" stop-color="blue"/></linearGradient>
            <radialGradient id="red"><stop offset="1" stop-color="red"/></radialGradient>
          </defs>
          <rect width="60" height="60" fill="url(#blue)"/>
          <rect x="60" width="60" height="60" fill="url(#red)"/>
        </svg>"""
    files['a.xhtml'] = files['a.xhtml'].replace(b'</body>', body.encode() + b'</body>')
    with ZipFile(path, 'w') as book:
        for name, data in files.items():
            book.writestr(name, data)

    for percentage, fallback in [(50, False), (75, True)]:
        page = browser.new_page(viewport={'width': 1280, 'height': 800})
        if fallback:
            page.add_init_script('window.Sanitizer = undefined')
        page.goto(url)
        page.evaluate("s => localStorage.setItem('local_readerReadingPositions', s)",
                      json.dumps({'id:theme-test': {'chapterHref': 'a.xhtml',
                                                   'scrollPercentage': percentage}}))
        page.reload()
        page.locator('.hidden-input').set_input_files(path)
        page.get_by_text('Line 39', exact=True).wait_for()
        page.wait_for_function("""() => Object.values(JSON.parse(localStorage.local_readerReadingPositions))
            .some(p => p.version === 3 && p.readingMode === 'continuous' && Number.isInteger(p.contentOffset))""", timeout=5000)
        root = page.locator('#book-content')
        actual = root.evaluate('el => 100 * el.scrollTop / (el.scrollHeight - el.clientHeight)')
        assert abs(actual - percentage) < 1, (percentage, actual)
        for gradient, color in [('linearGradient', 'blue'), ('radialGradient', 'red')]:
            stop = root.locator(f'{gradient}#{color} stop')
            assert stop.get_attribute('stop-color', timeout=2000) == color
        assert not page.evaluate("""() => performance.getEntriesByType('resource')
            .some(entry => entry.name.includes('PagedRenderer'))""")
        page.close()

    # A v2 pixel anchor and a paged logical offset should both find Line 20.
    prefix = 'PublishercoloursReadercolours' + ''.join(f'Line{i}' for i in range(20))
    for saved in [
        {'version': 2, 'block': 22, 'blockOffset': 0},
        {'version': 3, 'readingMode': 'paged', 'contentOffset': len(prefix)},
    ]:
        page = browser.new_page(viewport={'width': 900, 'height': 450})
        page.goto(url)
        saved['chapterHref'] = 'a.xhtml'
        page.evaluate("s => localStorage.setItem('local_readerReadingPositions', s)",
                      json.dumps({'id:theme-test': saved}))
        page.locator('.hidden-input').set_input_files(path)
        line = page.get_by_text('Line 20', exact=True)
        line.wait_for()
        page.wait_for_function("""offset => Object.entries(JSON.parse(localStorage.local_readerReadingPositions))
            .some(([key, p]) => key.startsWith('sha256:') && p.version === 3 &&
                  p.contentOffset === offset)""", arg=len(prefix), timeout=5000)
        y = line.evaluate("""(el, version) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const target = version === 2 ? el.getBoundingClientRect() : range.getBoundingClientRect();
            return target.top - document.querySelector('#book-content').getBoundingClientRect().top;
        }""", saved['version'])
        assert abs(y) <= 2, (saved, y)
        page.close()


if __name__ == '__main__':
    run(exercise)
