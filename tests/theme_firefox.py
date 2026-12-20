"""Exercise a temporary Firefox add-on across a restart in a disposable profile."""

import json
import os
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from theme_browser import make_book

ADDON_ID = "theme-test@localhost"


def run(root):
    profile = root / "profile"
    profile.mkdir()
    addon = root / "addon"
    book = root / "test.epub"
    make_book(book)
    uuid = str(uuid4())
    url = f"moz-extension://{uuid}/reader.html"

    def stage(src):
        shutil.copytree(src, addon, dirs_exist_ok=True)
        manifest = addon / "manifest.json"
        data = json.loads(manifest.read_text())
        data["browser_specific_settings"]["gecko"]["id"] = ADDON_ID
        manifest.write_text(json.dumps(data))

    def launch():
        opts = webdriver.FirefoxOptions()
        if os.getenv("FIREFOX"):
            opts.binary_location = os.environ["FIREFOX"]
        for arg in ["-headless", "-profile", str(profile)]:
            opts.add_argument(arg)
        opts.set_preference(
            "extensions.webextensions.uuids", json.dumps({ADDON_ID: uuid})
        )
        # Temporary installs are removed at shutdown. Keep the test origin and data.
        for key in ["keepUuidOnUninstall", "keepStorageOnUninstall"]:
            opts.set_preference("extensions.webextensions." + key, True)
        # Firefox requires privileged navigation for the moz-extension test URL.
        service = webdriver.FirefoxService(
            env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"}
        )
        return webdriver.Firefox(options=opts, service=service)

    def load():
        driver.install_addon(str(addon), temporary=True)
        driver.get(url)
        wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, ".epub-reader")))

    def click(label):
        selector = f'//button[@aria-label="{label}" or normalize-space(.)="{label}"]'
        wait.until(EC.element_to_be_clickable((By.XPATH, selector))).click()

    def settings():
        if not driver.find_elements(
            By.CSS_SELECTOR, 'button[aria-label="Reader settings"]'
        ):
            driver.find_element(By.CSS_SELECTOR, "input[type=file]").send_keys(
                str(book)
            )
        click("Reader settings")

    def upload(name):
        click("Add theme")
        driver.find_element(By.CSS_SELECTOR, 'input[accept*="json"]').send_keys(
            str(Path("themes", name + ".json").resolve())
        )
        click("Install theme")
        wait.until(
            lambda d: (
                d.execute_script("return document.documentElement.dataset.theme")
                == name
            )
        )

    def storage():
        return driver.execute_script(
            'return browser.storage.local.get(["reader-theme","reader-palettes-v1"])'
        )

    previous = os.getenv("OLD_FIREFOX_BUILD")
    stage(previous or "dist/firefox")
    with launch() as driver:
        wait = WebDriverWait(driver, 10)
        load()
        settings()
        upload("sepia")
        if previous:
            driver.get("about:blank")
            stage("dist/firefox")
            load()
            settings()
        assert storage()["reader-palettes-v1"][0]["id"] == "sepia"
        assert storage()["reader-theme"] == "sepia"
        upload("mulberry")
        driver.execute_script("localStorage.clear()")

    with launch() as driver:
        wait = WebDriverWait(driver, 10)
        load()
        assert (
            driver.execute_script("return document.documentElement.dataset.theme")
            == "mulberry"
        )
        assert len(storage()["reader-palettes-v1"]) == 2
        driver.set_window_size(390, 780)
        settings()
        click("Remove theme")
        wait.until(EC.alert_is_present()).accept()
        wait.until(lambda _: storage()["reader-theme"] == "auto")
        driver.execute_script("""return browser.storage.local.set({
          'reader-palettes-v1':Array.from({length:100},(_,i)=>({
          schemaVersion:1,name:'Palette '+i,id:'palette-'+i,appearance:'dark',
          variables:{'--text-color':'#eeeeee'}})), 'reader-theme':'palette-99'})""")
        wait.until(
            lambda d: len(d.find_elements(By.CSS_SELECTOR, ".theme-option")) == 104
        )
        click("Reset to System")
        wait.until(lambda _: storage()["reader-theme"] == "auto")
        print(
            "Firefox",
            driver.capabilities["browserVersion"],
            "restart and 100-theme test passed",
        )


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        run(Path(directory))
