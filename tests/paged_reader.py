"""Run against the packaged reader, using only generated local books."""
from zipfile import ZipFile
from playwright.sync_api import expect
from theme_browser import run
from browser_smoke import fixture_png


def exercise(browser, url, path):
    with ZipFile(path, 'w') as book:
        book.writestr('mimetype', 'application/epub+zip')
        book.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        manifest, spine = [], []
        for i in range(500):
            manifest.append(f'<item id="c{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            body = f'<h1>Section {i}</h1><img src="{i}.png" />'
            if i == 1:
                body += '<a href="498.xhtml#end">Skip ahead</a>'
            if i == 6:
                body = '<div style="width:1200px;height:1900px"><img style="position:absolute" src="6.png"/></div>'
            if i == 498:
                body += '<p>' + ('A very long paragraph. ' * 900) + '</p><p id="end">Destination</p>'
            book.writestr(f'{i}.png', fixture_png())
            book.writestr(f'{i}.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body>' + body + '</body></html>')
        book.writestr('book.opf', '<package><metadata><title>Pages</title></metadata><manifest>' +
                      ''.join(manifest) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')

    page = browser.new_page(viewport={'width': 1200, 'height': 800})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script("""
        window.live = new Set();
        const create = URL.createObjectURL, release = URL.revokeObjectURL;
        URL.createObjectURL = data => { const url = create(data); live.add(url); return url };
        URL.revokeObjectURL = url => { live.delete(url); release(url) };
    """)
    page.goto(url)
    page.locator('.hidden-input').set_input_files(path)
    page.locator('#chapter-0 h1').wait_for()
    assert not page.evaluate("performance.getEntriesByType('resource').some(e => e.name.includes('PagedRenderer'))")

    def layout(mode):
        page.get_by_label('Reader settings', exact=True).first.click()
        page.get_by_role('tab', name='Behavior').click()
        page.get_by_label('Reading layout').select_option(mode)
        page.get_by_label('Close settings').click()

    layout('auto')
    nav = page.get_by_role('navigation', name='Page navigation')
    spread = page.locator('.spread')
    forward = nav.get_by_role('button', name='Next page')
    back = nav.get_by_role('button', name='Previous page')
    expect(back).to_be_disabled()
    expect(nav).to_contain_text('Ch. 2')
    bar = page.get_by_role('progressbar', name='Book progress')
    expect(bar).to_be_visible()
    expect(bar).to_have_js_property('value', 1)
    expect(page.locator('.page-indicator')).to_have_count(0)
    # Hold a real pointer halfway through a cross-chapter turn. Check pixels
    # on both sides, since the label alone used to pass with a blank wedge.
    box = spread.bounding_box()
    left, top, width, height = [box[k] for k in ('x', 'y', 'width', 'height')]
    x, y = left + width - 10, top + 35
    stationary = dict(x=left + 8, y=top + 8, width=width / 2 - 28, height=height - 16)
    start = page.screenshot(clip=stationary)
    original = spread.screenshot()
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 365, y + 138, steps=6)
    reverse, under = spread.locator('.reverse'), spread.locator('.under')
    expect(reverse.locator('h1')).to_have_text('Section 2')
    expect(under.locator('h1')).to_have_text('Section 3')
    expect(bar).to_have_js_property('value', 1)
    assert page.screenshot(clip=stationary) == start
    assert spread.screenshot() != original
    assert reverse.evaluate("""el => {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        return m.b < -0.1 && getComputedStyle(el).clipPath.startsWith('polygon');
    }""")
    # Changing only the pointer's height changes the fold angle.
    page.mouse.move(x - 365, y + 32)
    assert reverse.evaluate("el => new DOMMatrix(getComputedStyle(el).transform).b > -0.5")
    expect(nav).to_contain_text('Ch. 2')
    page.mouse.move(x - 8, y)
    page.mouse.up()
    expect(forward).to_be_enabled()
    expect(bar).to_have_js_property('value', 1)
    assert spread.screenshot() == original
    assert spread.locator('.chapter-content-host').count() == 2
    assert page.evaluate('live.size') <= 4

    # Start with an upright fold. The print on the back of the sheet is
    # already in its final orientation, and release lands on the same pages.
    y = top + height / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - width * .55, y, steps=8)
    expect(reverse.locator('h1')).to_have_text('Section 2')
    assert reverse.evaluate('el => new DOMMatrix(getComputedStyle(el).transform).b === 0')
    page.mouse.up()
    expect(nav).to_contain_text('Ch. 3')
    assert 1 < bar.evaluate('el => el.value') < 2
    expect(reverse).to_have_count(0)
    assert spread.locator('.leaf').evaluate_all("""els => els.every(el =>
        getComputedStyle(el).transform === 'none' && getComputedStyle(el).clipPath === 'none')""")
    page.mouse.move(left + 8, top + height - 16)
    page.mouse.down()
    page.mouse.move(left + 430, top + height - 185, steps=8)
    expect(reverse.locator('h1')).to_have_text('Section 1')
    expect(under.locator('h1')).to_have_text('Section 0')
    page.mouse.up()
    expect(nav).to_contain_text('Ch. 2')
    expect(bar).to_have_js_property('value', 1)
    assert spread.screenshot() == original

    for i in range(2, 14, 2):
        forward.click()
        expect(nav).to_contain_text(f'Ch. {i+1} ·')
        assert page.locator('.chapter-content-host').count() <= 2
        assert page.evaluate('live.size') <= 4
        if i == 6:
            art = page.locator('article[data-chapter-index="6"] img')
            expect(art).to_be_in_viewport(ratio=0.99)
            expect(nav).to_contain_text('Ch. 8')
    for i in range(10, -1, -2):
        page.keyboard.press('ArrowLeft')
        expect(nav).to_contain_text(f'Ch. {i+1} ·')
    # A pending image gets dimensions after the first spread has settled.
    image = page.locator('article[data-chapter-index="0"] img')
    image.evaluate('''img => {
        img.style.width = '100%';
        img.style.height = '680px';
        img.dispatchEvent(new Event('load'));
    }''')
    expect(nav).to_contain_text('1–2/2')
    image.evaluate('''img => {
        img.style.cssText = '';
        img.dispatchEvent(new Event('load'));
    }''')
    expect(nav).to_contain_text('Ch. 2')
    page.get_by_text('Skip ahead').click()
    dest = spread.locator('.leaf:not([inert])').get_by_text('Destination', exact=True)
    expect(dest).to_be_in_viewport()
    expect(nav).to_contain_text('Ch. 499')
    # The destination is inside the old page. Reflow must follow the
    # fragment itself, even when that page splits into several new ones.
    page.set_viewport_size({'width': 420, 'height': 530})
    expect(page.locator('.spread')).to_have_attribute('data-stride', '1')
    expect(dest).to_be_in_viewport()
    page.set_viewport_size({'width': 1200, 'height': 800})
    expect(page.locator('.spread')).to_have_attribute('data-stride', '2')
    expect(dest).to_be_in_viewport()
    back.click()
    expect(back).to_be_enabled()
    expect(dest).not_to_be_in_viewport()
    forward.click()
    expect(back).to_be_enabled()
    expect(dest).to_be_in_viewport()
    page.keyboard.press('Alt+=')
    expect(dest).to_be_in_viewport()
    layout('single')
    expect(page.locator('.spread')).to_have_attribute('data-stride', '1')
    expect(dest).to_be_in_viewport()
    forward.click()
    expect(nav).to_contain_text('Ch. 500')
    expect(forward).to_be_disabled()
    expect(bar).to_have_js_property('position', 1)
    page.set_viewport_size({'width': 430, 'height': 700})
    layout('spread')
    expect(page.locator('.spread')).to_have_attribute('data-stride', '1')
    layout('continuous')
    page.locator('#book-content').wait_for()
    expect(bar).to_have_count(0)
    expect(page.locator('.page-indicator')).to_have_text('100 of 100%')
    page.keyboard.press('Control+End')
    page.wait_for_function('live.size === 0', timeout=5000)
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    run(exercise)
