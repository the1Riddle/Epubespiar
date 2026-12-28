"""Traverse the production reader in both directions, optionally with a local EPUB."""
import os
from pathlib import Path
from zipfile import ZipFile

from browser_smoke import fixture_png
from theme_browser import run


def illustrated_book(path):
    """Force a fresh layout on re-entry, with images well beyond the first view."""
    with ZipFile(path, 'w') as z:
        z.writestr('mimetype', 'application/epub+zip')
        z.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        z.writestr('chart.png', fixture_png())
        items = ['<item id="chart" href="chart.png" media-type="image/png"/>']
        spine = []
        for i in range(9):
            items.append(f'<item id="c{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            body = f'<h1>Section {i}</h1>'
            if i == 3:
                # None of the images specifies both intrinsic dimensions.
                for j in range(3):
                    body += ''.join(f'<p>Passage {j}.{n} with enough space to fill a line.</p>'
                                    for n in range(50))
                    body += '<img src="chart.png" style="width:95%"/>'
                body += '<p id="after-chart">Last passage after the final chart</p>'
            z.writestr(f'{i}.xhtml', f'<html xmlns="http://www.w3.org/1999/xhtml"><body>{body}</body></html>')
        z.writestr('book.opf', '<package><metadata><title>Illustrations</title></metadata><manifest>' +
                   ''.join(items) + '</manifest><spine>' + ''.join(spine) + '</spine></package>')


# Exercise the actual footer controls. Wait for visible images only. Offscreen
# columns are allowed to stay lazy, so decoding the entire chapter can hang.
WALK = """async checkPassage => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const spread = document.querySelector('.spread');
    const buttons = document.querySelectorAll('.paged-viewport nav button');
    const stride = Number(spread.dataset.stride);
    const pitch = spread.clientWidth / stride;
    const result = [];
    for (const direction of [1, 0]) {
        const pages = [];
        let passageVisits = 0;
        let progress = direction ? 1 : 100;
        for (let step = 0; step < 10000; step++) {
            const deadline = performance.now() + 8000;
            let leaves;
            while (true) {
                await frame();
                if (performance.now() > deadline) throw Error('Stalled on turn ' + step);
                if (buttons[0].disabled && buttons[1].disabled) continue;
                leaves = [...spread.querySelectorAll('.leaf:not([inert]) article')];
                let waiting = false;
                for (const leaf of leaves) {
                    const rect = leaf.getBoundingClientRect();
                    const body = leaf.querySelector('.chapter-content-host')?.shadowRoot;
                    if (!body) throw Error('Unreadable chapter ' + leaf.dataset.chapterIndex);
                    for (const img of body.querySelectorAll('img[src]')) {
                        const r = img.getBoundingClientRect();
                        if (r.right <= rect.left || r.left >= rect.right || !r.width) continue;
                        if (!img.complete) waiting = true;
                        else if (!img.naturalWidth) throw Error('Broken image on turn ' + step);
                    }
                }
                if (!waiting) break;
            }
            if (!leaves.length || spread.querySelectorAll('.chapter-content-host').length > stride)
                throw Error('Unexpected mounted chapter count at turn ' + step);
            const pct = parseInt(document.querySelector('.page-indicator').textContent);
            if (direction ? pct < progress : pct > progress) throw Error('Progress reversed at turn ' + step);
            progress = pct;
            const row = [];
            for (const leaf of leaves) {
                if (checkPassage && leaf.dataset.chapterIndex === '3') {
                    const body = leaf.querySelector('.chapter-content-host').shadowRoot;
                    const passage = body.getElementById('after-chart').getBoundingClientRect();
                    const view = leaf.getBoundingClientRect();
                    if (passage.left >= view.left - 1 && passage.right <= view.right + 1 &&
                        passage.top >= view.top - 1 && passage.bottom <= view.bottom + 1) passageVisits++;
                }
                const count = Math.round(leaf.parentElement.clientWidth / pitch);
                for (let i = 0; i < count; i++)
                    row.push([Number(leaf.dataset.chapterIndex), Number(leaf.dataset.page) + i]);
            }
            pages.push(...(direction ? row : row.reverse()));
            if (buttons[direction].disabled) break;
            buttons[direction].click();
        }
        if (checkPassage && passageVisits !== 1)
            throw Error('Last passage appeared ' + passageVisits + ' times, direction ' + direction);
        if (progress !== (direction ? 100 : 1)) throw Error('Wrong boundary progress ' + progress);
        result.push(pages);
    }
    return result;
}"""


def exercise(browser, url, fixture):
    supplied = os.getenv('EPUB_TEST_FILE')
    if not supplied:
        illustrated_book(fixture)
    book = Path(supplied).resolve(strict=True) if supplied else fixture
    for width in [1200, 510]:
        page = browser.new_page(viewport={'width': width, 'height': 800}, reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.goto(url)
        page.locator('.hidden-input').set_input_files(book)
        page.locator('#chapter-0 .chapter-content-host').wait_for()
        page.keyboard.press('Alt+p')
        page.locator('.paged-viewport nav button:enabled').first.wait_for()
        forward, backward = page.evaluate(WALK, not supplied)
        assert forward[0] == [0, 0]
        for (i, n), pair in zip(forward, forward[1:]):
            assert pair in ([i, n + 1], [i + 1, 0]), (width, i, n, pair)
        assert len(forward) == len(backward), (width, len(forward), len(backward))
        for a, b in zip(forward, reversed(backward)):
            assert a == b, (width, a, b)
        if not supplied:
            assert forward[-1] == [8, 0]
        assert not errors, errors
        print(browser.browser_type.name, width, forward[-1][0] + 1, 'chapters,',
              len(forward), 'pages each way')
        page.close()


if __name__ == '__main__':
    run(exercise)
