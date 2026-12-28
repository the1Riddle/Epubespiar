import { resolveArchivePath, resolvePath } from "../../services/epubProcesor/pathUtils.js";

// TOC paths are already rooted. In-book links are relative to the clicked chapter.
function findChapter(chapters, source, file) {
  const base = source.slice(0, source.lastIndexOf("/") + 1);
  const path = resolvePath(base, file);
  const exact = chapters.findIndex(chapter => chapter.href === path);
  if (exact >= 0) return exact;
  const member = resolveArchivePath("", path);
  if (!member) return -1;
  const decoded = chapters.findIndex(chapter => chapter.archivePath === member);
  if (decoded >= 0) return decoded;

  // Keep the legacy filename fallback only when it identifies a single chapter.
  const name = member.split("/").pop();
  const matches = chapters.filter(chapter => (chapter.archivePath || chapter.href).split("/").pop() === name);
  return matches.length === 1 ? chapters.indexOf(matches[0]) : -1;
}

export function useReaderNavigation({
  bookContent,
  chapters,
  currentChapter,
  sidebarOpen,
}) {
  const getScrollElement = () =>
    bookContent.value?.getContentElement?.() || null;
  const scrollUp = () => {
    if (bookContent.value?.turn) return bookContent.value.turn(-1);
    const element = getScrollElement();
    if (element)
      element.scrollBy({
        top: -Math.max(element.clientHeight * 0.9, 280),
        behavior: "smooth",
      });
  };

  const scrollDown = () => {
    if (bookContent.value?.turn) return bookContent.value.turn(1);
    const element = getScrollElement();
    if (element)
      element.scrollBy({
        top: Math.max(element.clientHeight * 0.9, 280),
        behavior: "smooth",
      });
  };

  const navigateToLocation = (href, sourceIndex) => {
    if (!href || !bookContent.value?.scrollToChapter) return;
    const [reference, ...hash] = href.split("#");
    const file = reference.split("?")[0];
    let fragment = hash.join("#");
    try {
      fragment = decodeURIComponent(fragment);
    } catch {
      // Some books contain literal percent signs in IDs.
    }
    const source = chapters.value[sourceIndex]?.href || "";
    const index = file
      ? findChapter(chapters.value, source, file)
      : sourceIndex ?? chapters.value.findIndex(c => c.href === currentChapter.value?.split("#")[0]);
    if (index < 0 || !chapters.value[index]) return;
    const target = chapters.value[index].href;
    currentChapter.value = fragment ? `${target}#${fragment}` : target;
    bookContent.value.scrollToChapter(index, fragment || null);
    if (window.innerWidth < 768) sidebarOpen.value = false;
  };

  const handleInternalNavigation = ({ href, chapterIndex }) =>
    navigateToLocation(href, chapterIndex);

  return {
    getScrollElement,
    scrollUp,
    scrollDown,
    navigateToLocation,
    handleInternalNavigation,
  };
}
