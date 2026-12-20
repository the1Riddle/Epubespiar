import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseTheme } from "../src/ui/reader/styles/themes/format.js";

const bundled = ["light", "green", "dark"];
const directory = fileURLToPath(new URL("../themes/", import.meta.url));

export function catalog(all) {
  const ids = [...bundled];
  if (all) {
    for (const file of readdirSync(directory)) {
      const id = file.slice(0, -5);
      if (file.endsWith(".json") && !ids.includes(id)) ids.push(id);
    }
  }
  return ids.map((id) => {
    const theme = parseTheme(readFileSync(directory + id + ".json", "utf8"));
    if (theme.id !== id) throw new Error("Theme ID must match filename " + id);
    return theme;
  });
}

// Only selected palettes enter the production module graph.
export function themeCatalog() {
  let dev;
  return {
    name: "reader-themes",
    configResolved(config) {
      dev = config.command === "serve";
    },
    resolveId(id) {
      if (id === "virtual:themes") return "\0virtual:themes";
    },
    load(id) {
      if (id !== "\0virtual:themes") return;
      const themes = catalog(dev);
      for (const theme of themes)
        this.addWatchFile(directory + theme.id + ".json");
      return "export default " + JSON.stringify(themes);
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync("dist/themes", { recursive: true });
  for (const theme of catalog(true)) {
    writeFileSync(
      "dist/themes/" + theme.id + ".json",
      JSON.stringify(theme, null, 2) + "\n",
    );
  }
}
