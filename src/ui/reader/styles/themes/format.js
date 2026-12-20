const colors = new Set([
  "--accent-color",
  "--active-bg",
  "--background-color",
  "--border-color",
  "--button-hover-bg",
  "--card-bg",
  "--chapter-syntax-builtin",
  "--chapter-syntax-comment",
  "--chapter-syntax-keyword",
  "--chapter-syntax-number",
  "--chapter-syntax-string",
  "--close-btn-bg",
  "--close-btn-border",
  "--close-btn-color",
  "--close-btn-hover-bg",
  "--close-btn-hover-border",
  "--code-bg",
  "--content-bg",
  "--content-text",
  "--control-bg",
  "--control-bg-hover",
  "--control-border",
  "--epub-container-bg",
  "--epub-text-color",
  "--expand-icon-hover",
  "--feature-bg",
  "--feature-bg-hover",
  "--feature-border",
  "--footer-border",
  "--heading-color",
  "--hover-bg",
  "--hover-outline-color",
  "--icon-color",
  "--input-bg",
  "--link-hover-bg",
  "--menu-border",
  "--nav-button-bg",
  "--primary-color",
  "--primary-light",
  "--root-text",
  "--scrollbar-thumb",
  "--scrollbar-thumb-hover",
  "--sidebar-bg-color",
  "--slider-bg",
  "--spinner-bg",
  "--text-color",
  "--text-color-secondary",
  "--text-muted",
  "--text-secondary",
  "--title-gradient-end",
  "--toolbar-bg-color",
  "--toolbar-bg-secondary",
  "--toolbar-sp-color",
]);

export const maxBytes = 65536;
const selectors = {
  variables: "",
  toolbar: " .header-toolbar",
  sidebar: " .sidebar",
  reader: " .epub-renderer",
  bookshelf: " .bookshelf-container",
  closeButton: " .close-book-btn",
};

function validColor(value) {
  if (typeof value !== "string" || value.length > 80) return false;
  if (
    /^(?:black|white|transparent|#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8}))$/i.test(
      value,
    )
  )
    return true;
  if (value === "var(--text-color)") return true;
  const match =
    /^rgba\((\d{1,3}), *(\d{1,3}), *(\d{1,3}), *(0(?:\.\d+)?|1)\)$/.exec(value);
  return !!match && match.slice(1, 4).every((n) => Number(n) <= 255);
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

export function parseTheme(text) {
  if (new TextEncoder().encode(text).length > maxBytes)
    throw Error("Themes must be 64 KB or smaller.");
  let theme;
  try {
    theme = JSON.parse(text);
  } catch {
    throw Error("Invalid JSON. Paste the entire theme file.");
  }
  if (
    record(theme) &&
    typeof theme.schemaVersion === "number" &&
    theme.schemaVersion > 1
  )
    throw Error(
      "This theme needs a newer reader. Update the extension or choose a format 1 theme.",
    );
  if (!record(theme) || theme.schemaVersion !== 1)
    throw Error("Expected theme schemaVersion 1.");
  if (
    typeof theme.id !== "string" ||
    !/^[a-z][a-z0-9-]{0,47}$/.test(theme.id) ||
    theme.id === "auto"
  )
    throw Error("Use a unique lowercase theme ID starting with a letter.");
  for (const key of ["name", "author", "version"]) {
    if (key !== "name" && !(key in theme)) continue;
    if (
      typeof theme[key] !== "string" ||
      !theme[key].trim() ||
      theme[key].length > 64
    )
      throw Error("Invalid theme " + key);
  }
  if (!["light", "dark"].includes(theme.appearance))
    throw Error("Appearance must be light or dark.");
  if (!record(theme.variables) || !Object.keys(theme.variables).length)
    throw Error("Provide at least one colour in variables.");
  for (const [scope, values] of Object.entries(theme)) {
    if (scope === "inheritScopes" && typeof values === "boolean") continue;
    if (
      [
        "schemaVersion",
        "id",
        "name",
        "author",
        "version",
        "appearance",
      ].includes(scope)
    )
      continue;
    if (!Object.hasOwn(selectors, scope) || !record(values))
      throw Error("Invalid theme section " + scope);
    for (const [key, value] of Object.entries(values)) {
      if (!colors.has(key)) throw Error("Unknown colour " + key);
      if (
        !validColor(value) ||
        (key === "--text-color" && value === "var(--text-color)")
      )
        throw Error("Invalid colour for " + key + ". Try a hex colour.");
    }
  }
  return theme;
}

// Prefer the page keys within each scope. Content aliases only affect reading.
export function readerColors(theme, base) {
  const color = (key, alias) =>
    theme.reader?.[key] ?? theme.reader?.[alias] ??
    theme.variables[key] ?? theme.variables[alias] ?? base.variables[key];
  const text = color("--text-color", "--content-text");
  return {
    "--epub-container-bg": color("--epub-container-bg", "--content-bg"),
    "--text-color": text === "var(--text-color)"
      ? theme.variables["--text-color"] ?? base.variables["--text-color"] : text,
  };
}

// Only validated colour values and extension-owned selectors reach the stylesheet.
export function themeCSS(theme, base) {
  const root = ':root[data-theme="' + theme.id + '"]';
  let css =
    root +
    "{color-scheme:" +
    theme.appearance +
    ";color:var(--root-text);background-color:var(--background-color)}";
  for (const [scope, selector] of Object.entries(selectors)) {
    const inherit = scope === "variables" || theme.inheritScopes !== false;
    const values = { ...(inherit && base[scope]), ...theme[scope] };
    // An explicit global override takes precedence over inherited component defaults.
    if (theme !== base && scope !== "variables") {
      for (const key of Object.keys(values)) {
        if (key in theme.variables && !Object.hasOwn(theme[scope] ?? {}, key))
          delete values[key];
      }
    }
    if (scope === "reader") Object.assign(values, readerColors(theme, base));
    const rules = Object.entries(values)
      .map(([key, value]) => key + ":" + value)
      .join(";");
    if (rules) css += root + selector + "{" + rules + "}";
  }
  if (theme.toolbar?.["--icon-color"])
    css += root + " .header-toolbar .g-svg{color:var(--icon-color)}";
  if (theme.toolbar?.["--title-gradient-end"])
    css +=
      root +
      " .header-toolbar .sidebar-text{background:linear-gradient(135deg,var(--hover-outline-color),var(--title-gradient-end));-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}";
  if (theme.appearance === "dark" && theme.inheritScopes !== false) {
    css +=
      root +
      " .header-toolbar select," +
      root +
      " .header-toolbar .settings-menu{background:var(--toolbar-bg-color);border-color:var(--menu-border)}" +
      root +
      " .header-toolbar select{color:var(--text-color)}" +
      root +
      " .sidebar.open{box-shadow:2px 0 8px rgba(0,0,0,.3)}" +
      root +
      " .sidebar-footer{border-top-color:var(--footer-border)}";
  }
  return css;
}
