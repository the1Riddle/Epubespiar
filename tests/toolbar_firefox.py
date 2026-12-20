"""Smoke-test the unpacked build without changing its manifest or reader URL."""

import os
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait


def check():
    options = webdriver.FirefoxOptions()
    options.add_argument("-headless")
    if os.getenv("FIREFOX"):
        options.binary_location = os.environ["FIREFOX"]
    # Limit browser UI automation to this driver's disposable profile.
    service = webdriver.FirefoxService(
        env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"}
    )
    artifact = Path(os.getenv("FIREFOX_BUILD", "dist/firefox")).resolve()
    with webdriver.Firefox(options=options, service=service) as driver:
        wait = WebDriverWait(driver, 12)
        driver.get("about:blank")
        addon = driver.install_addon(str(artifact), temporary=True)
        initial = driver.window_handles
        with driver.context("chrome"):
            uuid, widget = driver.execute_script("""
                const id = arguments[0];
                const uuid = JSON.parse(Services.prefs.getStringPref(
                    "extensions.webextensions.uuids"))[id];
                const widget = id.toLowerCase().replace(/[^a-z0-9_-]/g, "_")
                    + "-browser-action";
                const ui = window.CustomizableUI;
                ui.addWidgetToArea(widget, ui.AREA_NAVBAR);
                return [uuid, widget];
            """, addon)
            assert uuid, "Missing extension origin"
            # Click the inner action button. Clicking its wrapper can hit the menu.
            button = wait.until(EC.element_to_be_clickable((
                By.XPATH, f'//*[@id="{widget}"]//*[contains(@class,"unified-extensions-item-action-button")]'
            )))
            webdriver.ActionChains(driver).move_to_element(button).click().perform()

        url = f"moz-extension://{uuid}/reader.html"
        ready = EC.presence_of_element_located((By.CSS_SELECTOR, ".epub-reader"))
        try:
            wait.until(EC.new_window_is_opened(initial))
            wait.until(lambda d: any(
                opened_reader(d, handle, url) for handle in d.window_handles
                if handle not in initial
            ))
            wait.until(ready)
            print("Toolbar launch passed", driver.current_url)
        finally:
            # A successful direct load must never mask a toolbar failure.
            driver.get(url)
            wait.until(ready)
            print("Direct navigation passed", url)


def opened_reader(driver, handle, url):
    driver.switch_to.window(handle)
    return driver.current_url.startswith(url + "?instance=")


if __name__ == "__main__":
    check()
