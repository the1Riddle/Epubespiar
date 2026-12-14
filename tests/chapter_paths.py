"""Test links to offscreen chapters with duplicate filenames and escaped paths."""
import os
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import quote

from playwright.sync_api import sync_playwright


def write_book(path):
    paths = ['A/start.xhtml', 'A/index.xhtml', 'B/index.xhtml', 'B/第 4 章.xhtml']
    paths += [f'B/filler{i}.xhtml' for i in range(3)]
    links = ['../B/index.xhtml#passage', '', quote('第 4 章.xhtml') + '?lang=ja#' + quote('図'),
             '../A/start.xhtml#passage']
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as book:
        book.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        book.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        nav = ''.join(f'<li><a href="{quote(name)}">Entry {i}</a></li>'
                      for i, name in enumerate(paths))
        book.writestr('my nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml">'
                      f'<body><nav id="toc"><ol>{nav}</ol></nav></body></html>')
        manifest = ['<item id="nav" href="my%20nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>']
        spine = []
        for i, name in enumerate(paths):
            manifest.append(f'<item id="c{i}" href="{quote(name)}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            link = f'<a data-chapter-index="99" href="{links[i]}">Continue</a>' if i < len(links) else ''
            fragment = "図" if i == 3 else "passage"
            text = '<p>Chapter text</p>' * 35
            book.writestr(name, f'<html xmlns="http://www.w3.org/1999/xhtml"><body>'
                          f'<h1>{name}</h1><p id="{fragment}">{name}</p>{link}{text}</body></html>')
        book.writestr('book.opf', '<package><metadata><title>Paths</title></metadata><manifest>'
                      + ''.join(manifest) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')
    return paths


def exercise_paths(page, book):
    paths = write_book(book)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.locator('.hidden-input').set_input_files(book)
    page.locator('#chapter-0 a').wait_for()
    count = page.locator('article').count()
    print('Spine entries', count, 'expected', len(paths))
    assert count == len(paths)
    assert page.locator('.toc-label').all_text_contents() == [f'Entry {i}' for i in range(count)]
    for origin, destination in [(0, 2), (2, 3), (3, 0)]:
        page.locator(f'#chapter-{origin} a').click()
        page.wait_for_function("""index => {
            const node = document.querySelector('#chapter-' + index + ' .chapter-content-host')
                ?.shadowRoot?.querySelector('p');
            return node && Math.abs(node.getBoundingClientRect().top -
                document.querySelector('#book-content').getBoundingClientRect().top) <= 2;
        }""", arg=destination)
        target = page.locator(f'#chapter-{destination} p').first
        assert target.inner_text() == paths[destination]
        delta = target.evaluate("""el => el.getBoundingClientRect().top -
            document.querySelector('#book-content').getBoundingClientRect().top""")
        print(origin, destination, 'offset', delta)
        assert abs(delta) <= 2
    assert not errors, errors


def main():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        browser = (p.firefox.launch() if os.getenv('BROWSER') == 'firefox'
                   else p.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN')))
        page = browser.new_page()
        page.set_default_timeout(10000)
        page.goto(os.getenv('READER_URL', 'http://localhost:8080'))
        exercise_paths(page, Path(tmp) / 'paths.epub')
        browser.close()


if __name__ == '__main__':
    main()
