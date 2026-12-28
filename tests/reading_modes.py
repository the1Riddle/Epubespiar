"""Exercise logical position handoff, real pointer input and layout persistence."""
from zipfile import ZipFile
from playwright.sync_api import expect
from theme_browser import run


def check_character(page, offset):
    # Inspect the actual character, independently of the saved offset.
    assert page.locator('.chapter-content p').first.evaluate("""(p, offset) => {
        const text = p.firstChild;
        let index = 0;
        while (offset > 0) if (text.data[index++] !== ' ') offset--;
        while (text.data[index] === ' ') index++;
        const r = document.createRange();
        r.setStart(text, index);
        r.setEnd(text, index + 1);
        const a = r.getBoundingClientRect();
        const b = document.querySelector('#book-content, .spread').getBoundingClientRect();
        return a.left >= b.left && a.right <= b.right && a.bottom > b.top && a.top < b.bottom;
    }""", offset)


def exercise(browser, url, path):
    with ZipFile(path) as source:
        files = {name: source.read(name) for name in source.namelist()}
    words = ' '.join(f'word{i}' for i in range(3200))
    body = f'<p>{words}</p><h1>{"LongHeading" * 8}</h1>'
    files['a.xhtml'] = f'<html xmlns="http://www.w3.org/1999/xhtml"><body>{body}</body></html>'
    with ZipFile(path, 'w') as book:
        for name, data in files.items():
            book.writestr(name, data)

    page = browser.new_page(viewport={'width': 1120, 'height': 740}, has_touch=True)
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url)
    page.locator('.hidden-input').set_input_files(path)
    root = page.locator('#book-content')
    root.locator('p').wait_for()
    root.evaluate('el => el.scrollTop = 3341')
    saved = """() => Object.values(JSON.parse(localStorage.local_readerReadingPositions || '{}'))[0]"""
    page.wait_for_function("() => (" + saved + ")()?.contentOffset > 100")
    position = page.evaluate(saved)
    assert position["scrollPercentage"] > 1
    nav = page.get_by_role('navigation', name='Page navigation')
    spread = page.locator('.spread')
    bar = page.get_by_role('progressbar', name='Book progress')

    def toggle():
        page.keyboard.press('Alt+p')

    def settled():
        page.wait_for_function("!document.querySelector('.spread[data-turn]')")

    def verify(mode):
        page.wait_for_function('mode => (' + saved + ')()?.readingMode === mode', arg=mode)
        current = page.evaluate(saved)
        for field in ['chapterHref', 'contentOffset', 'scrollPercentage']:
            assert position[field] == current[field], (position, current)
        if mode == 'paged':
            expect(page.locator('.page-indicator')).to_have_count(0)
            expect(bar).to_have_js_property('value', current['scrollPercentage'])
        else:
            expect(bar).to_have_count(0)
            expect(page.locator('.page-indicator')).to_have_text(f"{current['scrollPercentage']} of 100%")
        check_character(page, position['contentOffset'])

    page.get_by_role('button', name='Switch to paged reading').click()
    verify('paged')
    expect(spread).to_have_attribute('data-stride', '2')
    toggle()
    verify('continuous')
    assert abs(root.evaluate('el => el.scrollTop') - 3341) <= 1
    toggle()
    verify('paged')
    page.set_viewport_size({'width': 700, 'height': 590})
    expect(spread).to_have_attribute('data-stride', '1')
    page.keyboard.press('Alt+=')
    page.wait_for_timeout(150)
    toggle()
    verify('continuous')
    toggle()
    verify('paged')
    # Stress handoffs without waiting for the persistence debounce between turns.
    page.evaluate("""async () => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        for (let i = 0; i < 100; i++) {
            document.querySelector('.layout-toggle').click();
            for (let n = 0; n < 100; n++) {
                await frame();
                if (i % 2 ? document.querySelector('nav[aria-label="Page navigation"] span')?.textContent.startsWith('Ch.')
                          : document.querySelector('#book-content')?.scrollTop > 0) break;
                if (n === 99) throw Error('Mode switch stalled at ' + i);
            }
        }
    }""")
    page.wait_for_timeout(850)
    verify('paged')
    assert page.locator('.chapter-content-host').count() == 1
    old = nav.text_content()
    box = spread.bounding_box()
    x, y = box['x'] + box['width'] - 12, box['y'] + 30
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 175, y + 30, steps=6)
    expect(spread).to_have_attribute('data-drag', 'flip-forward')
    page.mouse.move(x - 8, y)
    page.mouse.up()
    assert nav.text_content() == old
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 240, y + 32, steps=6)
    page.mouse.up()
    expect(nav).not_to_have_text(old)
    assert bar.evaluate('el => el.value') >= position["scrollPercentage"]
    settled()
    page.keyboard.press('ArrowLeft')
    expect(nav).to_have_text(old)
    settled()

    def settings():
        page.get_by_label('Reader settings', exact=True).first.click()
        page.get_by_role('tab', name='Behavior').click()

    settings()
    page.get_by_label('Reading layout').select_option('single')
    page.get_by_label('Page transition').select_option('slide')
    page.get_by_label('Close settings').click()
    page.touchscreen.tap(x, y)
    expect(nav).not_to_have_text(old)
    assert bar.evaluate('el => el.value') >= position["scrollPercentage"]
    settled()
    page.emulate_media(reduced_motion='reduce')
    page.keyboard.press('ArrowLeft')
    expect(nav).to_have_text(old)
    assert page.locator('.spread[data-turn]').count() == 0
    page.wait_for_function('() => (' + saved + ')()?.layout === "single"')
    # Returning to the page lands on its first line, which can be earlier
    # than the original character carried over from continuous scrolling.
    before_close = bar.evaluate('el => el.value')
    page.keyboard.press('Control+End')
    page.locator('.book-info').first.click()
    expect(nav).to_have_text(old)
    expect(bar).to_have_js_property('value', before_close)
    settings()
    expect(page.get_by_label('Reading layout')).to_have_value('single')
    expect(page.get_by_label('Page transition')).to_have_value('slide')
    page.get_by_label('Close settings').click()
    page.get_by_role('button', name='Switch to continuous scrolling').click()
    root.locator('p').wait_for()
    assert not errors, errors
    page.close()
    mobile_handoff(browser, url, path)


def mobile_handoff(browser, url, path):
    page = browser.new_page(viewport={'width': 360, 'height': 740}, has_touch=True,
                            is_mobile=browser.browser_type.name == 'chromium',
                            device_scale_factor=2, reduced_motion='reduce')
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url)
    page.locator('.hidden-input').set_input_files(path)
    root = page.locator('#book-content')
    root.locator('p').wait_for()
    toggle = page.locator('.layout-toggle')
    toggle.tap()
    expect(page.locator('.spread')).to_have_attribute('data-stride', '1')
    bar = page.get_by_role('progressbar', name='Book progress')
    expect(bar).to_be_visible()
    assert bar.bounding_box()['width'] == 360

    def zoom(percent):
        page.get_by_role('button', name='Reader settings', exact=True).tap()
        page.get_by_role('tab', name='Typography').tap()
        page.get_by_role('button', name=f'{percent}%', exact=True).tap()
        page.get_by_label('Close settings').tap()

    def check_width():
        # Overflow is clipped by the wrapper, so scrollWidth alone misses it.
        assert root.evaluate("""el => {
            const left = el.getBoundingClientRect().left;
            const body = el.querySelector('.chapter-content-host').shadowRoot;
            const range = document.createRange();
            return ['p', 'h1'].every(selector => {
                range.selectNodeContents(body.querySelector(selector));
                const rect = range.getBoundingClientRect();
                return rect.left >= left - 1 && rect.right <= left + el.clientWidth + 1;
            });
        }""")

    zoom(125)
    page.get_by_role('button', name='Next page').tap()
    expect(page.get_by_role('button', name='Previous page')).to_be_enabled()
    saved = """() => Object.values(JSON.parse(localStorage.local_readerReadingPositions || '{}'))[0]"""
    page.wait_for_function("() => (" + saved + ")()?.readingMode === 'paged' && (" + saved + ")().contentOffset > 0")
    offset = page.evaluate(saved)['contentOffset']
    toggle.tap()
    page.wait_for_function("() => (" + saved + ")()?.readingMode === 'continuous'")
    check_character(page, offset)
    check_width()
    root.evaluate('el => el.scrollTop += 1800')
    page.wait_for_function('n => (' + saved + ')().contentOffset > n', arg=offset)
    offset = page.evaluate(saved)['contentOffset']
    zoom(150)
    expect(page.locator('.content-wrapper')).to_have_css('transform', 'matrix(1.5, 0, 0, 1.5, 0, 0)')
    check_character(page, offset)
    check_width()
    for width, height in [(812, 375), (320, 640)]:
        page.set_viewport_size({'width': width, 'height': height})
        check_width()
    zoom(100)
    check_width()
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    run(exercise)
