import JSZip from "jszip";
import { parseAndProcessChapter } from "./processChapter.js";
import { parseTableOfContents } from "./parseTableOfContents.js";
import { resolvePath, resolveArchivePath } from "./pathUtils.js";

const MIN_TOC_SIZE_THRESHOLD = 3;
const MIN_SPINE_SIZE_FOR_FALLBACK = 5;

const parseOpfPath = (containerXml) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(containerXml, "application/xml");
  return doc.querySelector("rootfile")?.getAttribute("full-path") || null;
};

export async function parseEpubArchive(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);

  const containerContent = await zip
    .file("META-INF/container.xml")
    ?.async("string");
  if (!containerContent) {
    throw new Error("Invalid EPUB: Missing META-INF/container.xml");
  }

  const opfPath = parseOpfPath(containerContent);
  if (!opfPath) {
    throw new Error("Invalid EPUB: Could not determine OPF path");
  }

  const opfContent = await zip.file(opfPath)?.async("string");
  if (!opfContent) {
    throw new Error("Invalid EPUB: Missing package document");
  }

  const opfBasePath = opfPath.includes("/")
    ? opfPath.substring(0, opfPath.lastIndexOf("/") + 1)
    : "";
  const opfDoc = new DOMParser().parseFromString(opfContent, "application/xml");

  const metadata = {
    title:
      opfDoc
        .querySelector("metadata > title, metadata > dc\\:title")
        ?.textContent?.trim() || "Untitled",
    creator:
      opfDoc
        .querySelector("metadata > creator, metadata > dc\\:creator")
        ?.textContent?.trim() || "Unknown Author",
    identifier:
      opfDoc
        .querySelector("metadata > identifier, metadata > dc\\:identifier")
        ?.textContent?.trim() || "",
  };

  const manifestItems = Array.from(
    opfDoc.querySelectorAll("manifest > item"),
  ).map((item) => ({
    id: item.getAttribute("id") || "",
    href: item.getAttribute("href") || "",
    mediaType: item.getAttribute("media-type") || "",
    properties: item.getAttribute("properties") || "",
  }));

  const manifestById = new Map(manifestItems.map((item) => [item.id, item]));
  const spineItems = Array.from(opfDoc.querySelectorAll("spine > itemref"))
    .map((itemRef) => {
      const idref = itemRef.getAttribute("idref") || "";
      const entry = manifestById.get(idref);
      return entry?.href
        ? { id: idref, href: resolvePath(opfBasePath, entry.href) }
        : null;
    })
    .filter(Boolean);

  const parsedToc = await parseTableOfContents(zip, manifestItems, opfBasePath);
  const titles = new Map();
  let tocLinks = 0;
  function collectTitles(entries) {
    for (const { href, label, subitems } of entries) {
      const file = href.split(/[?#]/, 1)[0];
      if (file) {
        tocLinks++;
        // Several TOC anchors can share one spine document.
        if (!titles.has(file)) titles.set(file, label);
      }
      if (subitems.length) collectTitles(subitems);
    }
  }
  collectTitles(parsedToc);

  // Preserve manifest hrefs for bookmarks, but read the actual ZIP member.
  const chapterEntries = [];
  let total = 0;
  for (const { href } of spineItems) {
    const archivePath = resolveArchivePath("", href, zip.files);
    const member = archivePath && zip.file(archivePath);
    if (!member) continue;
    const index = chapterEntries.length;
    const title = titles.get(href) || titles.get(href.split("/").pop()) || `Section ${index + 1}`;
    // JSZip exposes the original length on compressed entries. Give short
    // or unmeasured pages a minimum share without inflating any chapters.
    const start = total;
    total += Math.max(1024, member._data?.uncompressedSize || 0);
    chapterEntries.push({ index, href, archivePath, title, start, end: total });
  }

  async function readChapter(index, acquire) {
    const { archivePath } = chapterEntries[index];
    const raw = await zip.file(archivePath).async("string");
    const base = archivePath.slice(0, Math.max(0, archivePath.lastIndexOf("/")));
    const content = await parseAndProcessChapter(raw, zip, base, acquire);
    const doc = new DOMParser().parseFromString(content, "text/html");
    const styles = Array.from(doc.querySelectorAll("style"), node => {
      const sheet = { css: node.textContent, media: node.media };
      node.remove();
      return sheet;
    });
    return { body: doc.body.innerHTML, styles };
  }

  const useSpineFallbackToc =
    tocLinks === 0 ||
    (tocLinks < MIN_TOC_SIZE_THRESHOLD &&
      spineItems.length > MIN_SPINE_SIZE_FOR_FALLBACK);

  const sidebarToc = useSpineFallbackToc
    ? chapterEntries.map((chapter) => ({
        label: chapter.title,
        href: chapter.href,
        subitems: [],
      }))
    : parsedToc;

  // Only a bookshelf write needs a base64 copy of the cover.
  const declared =
    manifestItems.find((item) =>
      item.properties.split(" ").includes("cover-image"),
    ) ||
    manifestById.get(
      opfDoc.querySelector('meta[name="cover"]')?.getAttribute("content"),
    );
  const candidates = [
    declared,
    ...manifestItems.filter((item) => item.mediaType.startsWith("image/")),
  ].filter(Boolean);
  async function readCover() {
    for (const item of candidates) {
      const entry = zip.file(resolveArchivePath(opfBasePath, item.href, zip.files));
      if (entry) return "data:" + item.mediaType + ";base64," + (await entry.async("base64"));
    }
    return null;
  }
  return {
    readCover,
    metadata,
    sidebarToc,
    chapterEntries,
    readChapter,
    spineItems,
  };
}
