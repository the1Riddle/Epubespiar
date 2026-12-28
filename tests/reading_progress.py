"""Check the toolbar through lazy chapter expansion, reverse scroll and legacy restore."""
import zipfile

from playwright.sync_api import expect


def check_progress(page, path):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as book:
        book.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        book.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        items, spine = [], []
        for i, count in enumerate([22, 18, 25, 18, 21, 250, 31, 30, 56, 62]):
            items.append(f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            text = ''.join(f'<p>Paragraph {j} in chapter {i}.</p>' for j in range(count))
            book.writestr(f'c{i}.xhtml', f'<html xmlns="http://www.w3.org/1999/xhtml">'
                          f'<body><h1>Part {i}</h1>{text}</body></html>')
        book.writestr('book.opf', '<package><metadata><title>Progress</title></metadata><manifest>'
                      + ''.join(items) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')

    # v0.4.0 recorded chapterHref and a whole-book percentage, without a block.
    # Closing the previous book can still be saving the same positions map.
    page.evaluate("""() => {
        const key = 'readerReadingPositions';
        return navigator.locks.request(key, async () => {
            const storage = window.chrome?.storage?.local;
            const saved = storage ? (await storage.get(key))[key] : JSON.parse(localStorage.getItem('local_' + key));
            const positions = {...saved, 'meta:progress::unknown author': {chapterHref:'c2.xhtml', scrollPercentage:10}};
            if (storage) await storage.set({[key]:positions});
            else localStorage.setItem('local_' + key, JSON.stringify(positions));
        });
    }""")
    page.locator('.hidden-input').set_input_files(path)
    page.wait_for_function("""() => {
        const root = document.querySelector('#book-content');
        const chapter = document.querySelector('#chapter-2');
        if (!chapter?.querySelector('.chapter-content-host')) return false;
        const y = root.getBoundingClientRect().top;
        return chapter.getBoundingClientRect().top <= y + 1 && chapter.getBoundingClientRect().bottom > y;
    }""")
    page.evaluate("""() => {
        const root = document.querySelector('#book-content');
        const label = document.querySelector('.page-indicator');
        window.readPercent = () => parseInt(label.textContent);
        window.trace = [];
        new MutationObserver(() => trace.push(readPercent())).observe(label, {
            subtree:true, childList:true, characterData:true
        });
        root.scrollTop = 0;
    }""")
    expect(page.locator('.page-indicator')).to_have_text('1 of 100%')
    page.evaluate('() => { window.trace = [1] }')
    for index in range(1, 7):
        prior = page.evaluate("() => readPercent()")
        article = page.locator(f'#chapter-{index}')
        article.evaluate('el => el.scrollIntoView()')
        article.locator('h1').wait_for()
        page.wait_for_function('prior => readPercent() > prior', arg=prior)
        if index == 5:
            root = page.locator('#book-content')
            root.evaluate('el => el.scrollTop += 3200')
            page.wait_for_function('previous => readPercent() > previous', arg=prior + 5)
            before = page.evaluate('() => readPercent()')
            article.locator('p').last.evaluate("el => el.style.height = '6000px'")
            page.wait_for_timeout(200)
            assert page.evaluate('() => readPercent()') >= before
        page.wait_for_timeout(120)
    root = page.locator('#book-content')
    root.evaluate('el => el.scrollTop = el.scrollHeight')
    expect(page.locator('.page-indicator')).to_have_text('100 of 100%')
    page.locator('#chapter-9 h1').wait_for()
    page.wait_for_timeout(250)
    trace = page.evaluate('() => window.trace')
    print('Forward progress', trace)
    assert trace == sorted(trace) and trace[-1] == 100 and len(trace) >= 7
    assert root.evaluate('el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1')
    root.evaluate('el => el.scrollTop -= 500')
    expect(page.locator('.page-indicator')).not_to_have_text('100 of 100%')
    root.evaluate('el => el.scrollTop = 0')
    expect(page.locator('.page-indicator')).to_have_text('1 of 100%')
