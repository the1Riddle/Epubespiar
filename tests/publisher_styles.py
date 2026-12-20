"""Exercise publisher CSS in the reader without depending on a specific title."""
import zipfile

from browser_smoke import fixture_png


def check_publisher_styles(page, path):
    with zipfile.ZipFile(path, 'w') as book:
        book.writestr('mimetype', 'application/epub+zip')
        book.writestr('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
        book.writestr('book.opf', """<package><metadata><title>Publisher styles</title></metadata>
            <manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/>
            <item id="art" href="art.xhtml" media-type="application/xhtml+xml"/>
            <item id="image" href="art.png" media-type="image/png"/>
            <item id="css" href="layout.css" media-type="text/css"/></manifest>
            <spine><itemref idref="one"/><itemref idref="art"/></spine></package>""")
        book.writestr('art.png', fixture_png())
        book.writestr('art.xhtml', """<html xmlns="http://www.w3.org/1999/xhtml">
            <head><style>
                .sheet { position: relative; width: 700px; height: 700px }
                .layer { position: absolute }
                .artwork { position: absolute; width: 700px; height: 700px }
                .magnifier { display: none }
            </style></head>
            <body><div class="sheet">
                <div class="layer"><img class="artwork" src="art.png" /></div>
                <div class="magnifier"><img src="art.png" /></div>
            </div></body></html>""")
        book.writestr('layout.css', r"""
            [data-type="tip"] { display: flex; gap: 12px }
            [role="note"] { border-left: 5px solid currentColor }
            [epub\:type~="warning"]::before { content: "Caution" }
            [data-section="references"] { border-top: 2px solid currentColor }
            hr { border: 0; background-color: rgb(117, 125, 141) }
        """)
        book.writestr('one.xhtml', """<html xmlns="http://www.w3.org/1999/xhtml"
            xmlns:epub="http://www.idpf.org/2007/ops">
            <head><link rel="stylesheet" href="layout.css"/></head><body>
            <aside data-type="tip"><span>Tip</span><span>Details</span></aside>
            <div role="note">Explanation</div>
            <section epub:type="warning">Check your work</section>
            <footer data-section="references">References</footer>
            <hr style="width: 120px; height: 3px; margin-left: 0" />
            </body></html>""")
    page.locator('.hidden-input').set_input_files(path)
    host = page.locator('.chapter-content-host').first
    host.locator('hr').wait_for(state='attached')
    for theme in ['light', 'dark']:
        page.emulate_media(color_scheme=theme)
        page.locator(f'.chapter-content-host[data-appearance="{theme}"]').first.wait_for()
        styles = host.evaluate("""host => {
            const css = (selector, pseudo) => getComputedStyle(host.shadowRoot.querySelector(selector), pseudo);
            return [css('aside').display, css('aside').gap, css('.chapter-content > div').borderLeftWidth,
                css('section', '::before').content, css('footer').borderTopWidth,
                css('hr').width, css('hr').height, css('hr').backgroundColor];
        }""")
        print(theme, styles)
        assert styles == ['flex', '12px', '5px', '"Caution"', '2px', '120px', '3px', 'rgb(117, 125, 141)']


    page.locator('#chapter-1').evaluate('article => article.scrollIntoView()')
    image = page.locator('#chapter-1 .artwork')
    image.wait_for(state='visible')
    page.wait_for_function("""() => document.querySelector('#chapter-1 .chapter-content-host')
        ?.shadowRoot?.querySelector('.artwork')?.naturalWidth > 0""")
    original = page.viewport_size
    try:
        for width in (1150, 430, 1150):
            page.set_viewport_size({'width': width, 'height': 800})
            size = image.evaluate("""img => {
                const available = img.closest('.chapter-content').clientWidth;
                return [img.offsetWidth, img.offsetHeight, Math.min(700, available)];
            }""")
            print('Comic page', width, size)
            assert size[0] == size[1] == size[2] > 300
            assert page.locator('#chapter-1 .magnifier img').is_hidden()
    finally:
        page.set_viewport_size(original)
