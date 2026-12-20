import test from "node:test";
import assert from "node:assert/strict";
import { catalog } from "../scripts/theme-catalog.js";
import { parseTheme, themeCSS } from "../src/ui/reader/styles/themes/format.js";

const [light, green, dark] = catalog(false);
const sample = {
  schemaVersion: 1,
  id: "ink",
  name: "Ink",
  appearance: "dark",
  variables: { "--text-color": "#123456" },
};

test("store bundles exactly three palettes and every source round-trips", () => {
  assert.deepEqual(
    catalog(false).map((t) => t.id),
    ["light", "green", "dark"],
  );
  for (const theme of catalog(true)) {
    assert.deepEqual(parseTheme(JSON.stringify(theme)), theme);
  }
  assert.match(themeCSS(green, dark), /\.epub-renderer\{--content-bg:#111827/);
  assert.match(themeCSS(light, light), /color-scheme:light/);
});

test("partial themes inherit defaults and can override individual scopes", () => {
  const css = themeCSS(
    { ...sample, toolbar: { "--text-color": "#fff" } },
    dark,
  );
  assert.match(css, /--background-color:#2a2a2e/);
  assert.match(css, /--text-color:#123456/);
  assert.match(css, /\.header-toolbar\{[^}]*--text-color:#fff/);
  assert.doesNotMatch(css, /\.sidebar\{[^}]*--text-color:/);
});

test("reject malformed, oversized and unsupported themes", () => {
  for (const text of ["{", " ".repeat(65537), "null", "[]"]) {
    assert.throws(() => parseTheme(text));
  }
  for (const patch of [
    { schemaVersion: 2 },
    { id: "auto" },
    { id: 'x"]{}' },
    { appearance: "unknown" },
    { variables: {} },
    { css: "body{}" },
    { toolbar: { "--unknown": "#fff" } },
    { reader: { "--content-bg": "url(https://example.org)" } },
    { variables: { "--text-color": "#fff;display:none" } },
    { sidebar: { "--text-color": "rgba(256,0,0,1)" } },
  ])
    assert.throws(() => parseTheme(JSON.stringify({ ...sample, ...patch })));
});
