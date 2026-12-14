"""Check visible chapter content and toolbar controls in the same reader session."""
from browser_smoke import write_epub


def check_controls(page, path):
    write_epub(path)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(10000)
    page.locator('.hidden-input').set_input_files(path)
    first = page.locator('#chapter-0')
    first.locator('h1').wait_for(state='visible')
    assert first.locator('h1').inner_text() == 'Reader security fixture'
    assert page.locator('#chapter-1 p').inner_text() == 'Visible chapter text.'
    assert first.locator('script, [onerror], a[href^="javascript:"], #untrusted-blob[src]').count() == 0
    assert first.locator('#svg-cover').get_attribute('href').startswith('blob:')
    assert first.locator('#test-cover').evaluate('async img => { await img.decode(); return img.naturalWidth }') == 1
    for title, selector, shortcut in [
        ('Toggle Sidebar', '.sidebar.open', 'Control+['),
        ('Open Bookshelf', '.bookshelf-container', 'Control+Home'),
        ('Reader settings', 'dialog.reader-settings[open]', 'Control+F9'),
    ]:
        panel = page.locator(selector)
        page.get_by_title(title, exact=True).first.click()
        panel.wait_for(state='visible')
        page.keyboard.press(shortcut)
        panel.wait_for(state='hidden')
        page.keyboard.press(shortcut)
        panel.wait_for(state='visible')
        page.keyboard.press(shortcut)
        panel.wait_for(state='hidden')
    assert first.locator('p').inner_text() == 'Hello, Epubespiar.'
    assert not errors, errors
