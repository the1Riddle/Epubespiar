import { parseTheme } from "./format.js";

const palettes = "reader-palettes-v1";
const selection = "reader-theme";
const cache = "reader-theme-cache-v1";
const legacyPrefix = "reader-palette:";

export function newer(version, previous = "0") {
  const numeric = /^\d+(?:\.\d+){0,2}$/;
  if (!version || !numeric.test(version) || !numeric.test(previous))
    return false;
  const a = version.split(".");
  const b = previous.split(".");
  for (let i = 0; i < 3; i++) {
    const delta = BigInt(a[i] ?? 0) - BigInt(b[i] ?? 0);
    if (delta) return delta > 0n;
  }
  return false;
}

export function candidate(text, bundled, installed) {
  const theme = parseTheme(text);
  if (bundled.some((t) => t.id === theme.id))
    throw Error("This ID belongs to a built-in theme.");
  const previous = installed.find((t) => t.id === theme.id);
  if (previous && !newer(theme.version, previous.version))
    throw Error(
      "Already installed. Use a higher numeric version or change the theme ID.",
    );
  return { theme, previous };
}

// Decode each entry independently so a damaged palette cannot block startup.
export function decode(items, id, bundled) {
  const ids = new Set(bundled.map((t) => t.id));
  const installed = [];
  for (const item of Array.isArray(items) ? items : []) {
    try {
      const theme = parseTheme(JSON.stringify(item));
      if (!ids.has(theme.id)) {
        installed.push(theme);
        ids.add(theme.id);
      }
    } catch {
      /* Skip invalid or newer formats. */
    }
  }
  return { installed, id: ids.has(id) ? id : "auto" };
}

export function themeStore(bundled, storage, local, locks) {
  function cached() {
    try {
      const snapshot = JSON.parse(local?.getItem(cache) ?? "null");
      if (snapshot) return decode(snapshot.installed, snapshot.id, bundled);
    } catch {
      /* Fall back to pre-migration data. */
    }
    return legacy();
  }

  function legacy() {
    if (storage) {
      try {
        if (local?.getItem(cache)) return { installed: [], id: "auto" };
      } catch {
        /* Continue with available storage. */
      }
    }
    const items = [];
    let id;
    try {
      for (const key of Object.keys(local)) {
        if (!key.startsWith(legacyPrefix)) continue;
        try {
          const theme = parseTheme(local.getItem(key));
          if (key === legacyPrefix + theme.id) items.push(theme);
        } catch {
          /* Ignore damaged legacy entries. */
        }
      }
      id =
        local.getItem(selection) ??
        JSON.parse(
          local.getItem("local_reader-theme") ??
            local.getItem("local_mode") ??
            "null",
        ) ??
        local.getItem("vueuse-color-scheme");
    } catch {
      /* Local storage is optional in an extension. */
    }
    return decode(items, id, bundled);
  }

  function mirror(state) {
    local.setItem(cache, JSON.stringify(state));
    try {
      local.setItem(selection, state.id);
      for (const theme of state.installed)
        local.removeItem(legacyPrefix + theme.id);
    } catch {
      /* The snapshot is already saved. */
    }
  }

  async function save(state) {
    if (!storage) return mirror(state);
    await storage.local.set({
      [palettes]: state.installed,
      [selection]: state.id,
    });
    try {
      mirror(state);
    } catch {
      /* Extension storage is authoritative. */
    }
  }

  // Serialize read-modify-write across reader tabs, including first-run migration.
  function transaction(change, commit) {
    async function run() {
      let state;
      let migrate = false;
      if (storage) {
        const raw = await storage.local.get([palettes, selection, "mode"]);
        migrate = !Object.hasOwn(raw, palettes);
        // A cleared extension store must not resurrect a stale startup cache.
        const old = migrate ? legacy() : null;
        state = decode(
          migrate ? old.installed : raw[palettes],
          raw[selection] ?? (migrate ? (raw.mode ?? old.id) : "auto"),
          bundled,
        );
      } else state = cached();
      if (change) {
        state = change(state);
        await save(state);
      } else if (migrate) {
        commit(state);
        await save(state);
        return;
      } else if (storage) {
        try {
          mirror(state);
        } catch {
          /* Best-effort startup cache. */
        }
      }
      commit(state);
    }
    return locks ? locks.request("reader-theme-write", run) : run();
  }

  function subscribe(refresh) {
    if (storage) {
      storage.onChanged.addListener((changes, area) => {
        if (area === "local" && (changes[palettes] || changes[selection]))
          refresh();
      });
    } else {
      window.addEventListener("storage", (e) => {
        if (!e.key || e.key === cache) refresh();
      });
    }
  }
  return { cached, transaction, subscribe };
}
