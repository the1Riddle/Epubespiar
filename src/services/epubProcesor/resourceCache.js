// One cache per open book. Each chapter owns a path at most once, even if
// several CSS rules or images reference it while extraction is still pending.
export function createResourceCache() {
  const entries = new Map();
  const urls = new Set();
  let closed = false;
  let bytes = 0;

  function acquire(owner, path, extract) {
    if (closed) throw new Error("Book closed");
    let entry = entries.get(path);
    if (!entry) {
      entry = { owners: new Set() };
      entries.set(path, entry);
      entry.pending = extract().then(value => {
        if (entries.get(path) !== entry) return "";
        entry.size = typeof value === "string" ? value.length * 2 : value.size;
        bytes += entry.size;
        if (typeof value === "string") return value;
        entry.url = URL.createObjectURL(value);
        urls.add(entry.url);
        return entry.url;
      }).catch(error => {
        if (entries.get(path) === entry) entries.delete(path);
        throw error;
      });
    }
    entry.owners.add(owner);
    return entry.pending;
  }

  function release(owner) {
    for (const [path, entry] of entries) {
      if (!entry.owners.delete(owner) || entry.owners.size) continue;
      entries.delete(path);
      bytes -= entry.size || 0;
      if (entry.url) {
        urls.delete(entry.url);
        URL.revokeObjectURL(entry.url);
      }
    }
  }

  function dispose() {
    closed = true;
    for (const url of urls) URL.revokeObjectURL(url);
    bytes = 0;
    urls.clear();
    entries.clear();
  }

  return { acquire, release, dispose, get bytes() { return bytes; }, isTrusted: url => urls.has(url) };
}
