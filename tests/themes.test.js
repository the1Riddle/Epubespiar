import test from "node:test";
import assert from "node:assert/strict";
import { catalog } from "../scripts/theme-catalog.js";
import { parseTheme, themeCSS } from "../src/ui/reader/styles/themes/format.js";

import {
  candidate,
  decode,
  themeStore,
} from "../src/ui/reader/styles/themes/storage.js";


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

const bundled = [light, green, dark];
const existing = { ...sample, version: "1.9.0" };

test("updates require a strictly newer numeric version and protect built-ins", () => {
  const inspect = (patch) =>
    candidate(JSON.stringify({ ...existing, ...patch }), bundled, [existing]);
  assert.equal(inspect({ version: "1.10.0" }).previous, existing);
  for (const version of ["1.9", "1.9.0", "1.8.99", undefined, "latest"])
    assert.throws(() => inspect({ version }), /Already installed/);
  for (const { id } of bundled)
    assert.throws(() => inspect({ id, version: "99" }), /built-in/);
});

test("reject unsupported formats and CSS injection", () => {
  assert.throws(
    () => parseTheme(JSON.stringify({ ...sample, schemaVersion: 2 })),
    /newer reader/,
  );
  for (const value of [
    "@import 'x'",
    "var(--text-color)",
    "#fff}body{display:none",
    "url(data:text/plain,x)",
  ])
    assert.throws(() =>
      parseTheme(
        JSON.stringify({ ...sample, variables: { "--text-color": value } }),
      ),
    );
});

test("isolate damaged entries and recover a missing selection", () => {
  const items = [
    null,
    {},
    existing,
    existing,
    { ...sample, id: "green" },
    { ...sample, id: "bad", schemaVersion: 3 },
  ];
  assert.deepEqual(decode(items, "bad", bundled), {
    installed: [existing],
    id: "auto",
  });
  assert.deepEqual(decode(null, "dark", bundled), {
    installed: [],
    id: "dark",
  });
});

function setup(initial = {}) {
  const raw = { ...initial };
  const local = {
    getItem(key) {
      return this[key] ?? null;
    },
    setItem(key, value) {
      this[key] = value;
    },
    removeItem(key) {
      delete this[key];
    },
  };
  const storage = {
    local: {
      async get() {
        return structuredClone(raw);
      },
      async set(values) {
        Object.assign(raw, structuredClone(values));
      },
    },
  };
  return { raw, local, storage, store: themeStore(bundled, storage, local) };
}

test("migrate legacy palettes once and prefer extension data after restart", async () => {
  const { local, raw, store } = setup({ "reader-theme": "ink", mode: "green" });
  local["reader-palette:ink"] = JSON.stringify(existing);
  local["reader-palette:broken"] = "{";
  await store.transaction(null, (state) => assert.equal(state.id, "ink"));
  assert.deepEqual(raw["reader-palettes-v1"], [existing]);
  assert.equal(local["reader-palette:ink"], undefined);
  local["reader-theme-cache-v1"] = "invalid";
  raw["reader-theme"] = "dark";
  await store.transaction(null, (state) => assert.equal(state.id, "dark"));
  assert.deepEqual(store.cached(), { installed: [existing], id: "dark" });
  const legacy = setup({ mode: "green" });
  await legacy.store.transaction(null, (state) =>
    assert.equal(state.id, "green"),
  );
});

test("failed save cannot publish a new palette or change the mirror", async () => {
  const { store, storage, raw } = setup({
    "reader-theme": "green",
    "reader-palettes-v1": [],
  });
  await store.transaction(null, () => {});
  storage.local.set = async () => {
    throw Error("QUOTA_BYTES");
  };
  let committed = false;
  await assert.rejects(
    store.transaction(
      () => ({ id: "ink", installed: [existing] }),
      () => (committed = true),
    ),
    /QUOTA/,
  );
  assert.equal(committed, false);
  assert.equal(raw["reader-theme"], "green");
  assert.equal(store.cached().id, "green");
});

test("100 palettes load even if the startup cache is full", async () => {
  const installed = Array.from({ length: 100 }, (_, i) => ({
    ...existing,
    id: "ink-" + i,
  }));
  const { store, local } = setup({
    "reader-theme": "ink-99",
    "reader-palettes-v1": installed,
  });
  local.setItem = () => {
    throw Error("quota");
  };
  await store.transaction(null, (state) =>
    assert.deepEqual(state, { installed, id: "ink-99" }),
  );
});

test("clearing extension storage does not resurrect cached themes", async () => {
  const { store, raw } = setup({
    "reader-theme": "ink",
    "reader-palettes-v1": [existing],
  });
  await store.transaction(null, () => {});
  delete raw["reader-theme"];
  delete raw["reader-palettes-v1"];
  await store.transaction(null, (state) =>
    assert.deepEqual(state, { installed: [], id: "auto" }),
  );
});

test("reader aliases apply only to the page and explicit page keys take priority", () => {
  const theme = {
    ...sample,
    variables: { "--content-bg": "#abc", "--content-text": "#456" },
  };
  assert.match(themeCSS(theme, dark), /\.epub-renderer\{[^}]*--epub-container-bg:#abc;--text-color:#456/);
  theme.reader = { "--text-color": "#123", "--content-text": "#fff" };
  assert.match(themeCSS(theme, dark), /\.epub-renderer\{--text-color:#123;/);
});
