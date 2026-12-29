import { finishInterception } from "../../services/epubProcesor/downloadEpub.js";
import { nextTick, ref, shallowReactive } from "vue";
import { getPosition } from "../../services/library/bookData.js";
import { trackOnlineBookDownload } from "../../services/epubProcesor/onlineBookDownloads.js";
import { createChapterManager } from "../../services/epubProcesor/chapterManager.js";
import useBookStorage from "../useBookStorage.js";
import { importDetails, onlineCollectionFor, remoteFilename } from "../../services/library/bookSource.js";
import { validateFile, validateURL } from "../../utils/security.js";
import { fetchWithRetry } from "../../services/epubHttps/fetchWithRetry.js";
import { MAX_FILE_SIZE, readLimitedBlob } from "../../services/epubHttps/limitedResponse.js";
import { parseEpubArchive } from "../../services/epubProcesor/parseEpubArchive.js";

const ALLOWED_TYPES = ["application/epub+zip"];

export function useBookLoader({
  refs,
  addNotification,
  resetReaderState,
  manager,
  flushReadingPosition,
  onSaved,
  onOpened,
  persistReadingPosition,
}) {
  const storage = useBookStorage();
  let busy = false;
  const {
    autoAddToBookshelf,
    settingsReady,
    temporaryBook,
    bookContent,
    isLoadingBook,
    loadingTitle,
    loadingMessage,
    loadingSubtitle,
    showLoadingProgress,
    downloadableBook,
    currentEpubUrl,
    onlineLoadError,
    currentBookKey,
    chapters,
    tableOfContents,
    currentChapter,
    spineItems,
  } = refs;

  async function addToShelf(book, { opened, insertOnly = false }) {
    const { id, getFile, metadata, readCover, sourceUrl, download } = book;
    const existing = insertOnly ? null : await storage.getBook(id);
    const cover = (await readCover()) || existing?.cover;
    const details = importDetails(existing, sourceUrl);
    if (download?.exportedAt) details.exportedAt = download.exportedAt;
    await storage.saveBook({
      ...existing,
      id,
      file: getFile(),
      ...details,
      title: metadata.title,
      author: metadata.creator,
      metadata,
      cover,
      lastOpened: opened ? new Date().toISOString() : existing?.lastOpened,
    }, { insertOnly });
    try {
      localStorage.setItem("reader-has-imported", "true");
      if (download?.exportedAt) {
        // The download may have completed during the IndexedDB transaction.
        if (!details.exportedAt) await storage.updateBook(id, { exportedAt: download.exportedAt });
        return null;
      }
      const collectionId = onlineCollectionFor(id, !!sourceUrl);
      if (download && collectionId) {
        download.collectionId = collectionId;
        for (const pendingId of download.pending) trackOnlineBookDownload(pendingId, id, collectionId);
      }
      return collectionId;
    } catch {
      // The book is already in IndexedDB even if collection storage is full.
      addNotification({ message: "Book saved, but library preferences could not be updated.", type: "error" });
      return undefined;
    }
  }

  const savingBook = ref(false);
  async function saveTemporaryBook() {
    const book = temporaryBook.value;
    if (!book || book.savedElsewhere || savingBook.value) return false;
    savingBook.value = true;
    try {
      let position = bookContent.value?.position?.();
      const collectionId = await addToShelf(book, { opened: true, insertOnly: true });
      // The user may have closed or switched books during the write.
      if (temporaryBook.value === book) {
        position = bookContent.value?.position?.() ?? position;
        currentBookKey.value = book.id;
        temporaryBook.value = null;
      }
      const saved = !position || await persistReadingPosition(book.id, position);
      onSaved();
      if (saved && collectionId !== undefined) addNotification({ message: "Added to bookshelf", type: "success" });
      return true;
    } catch (error) {
      if (error.name === "ConstraintError") {
        book.savedElsewhere = true;
        addNotification({ message: "This book is already on the bookshelf." });
        return false;
      }
      addNotification({ message: "Could not add the book. Check available storage and try again.", type: "error" });
      return false;
    } finally {
      savingBook.value = false;
    }
  }

  const loadEpub = async (file, { sourceUrl = null, storedId = null, importToShelf = false } = {}) => {
    if (!file || busy) return false;
    busy = true;
    await settingsReady;
    const shouldSave = importToShelf || autoAddToBookshelf.value;
    // An explicit shelf import while reading should leave the current book open.
    const shouldOpen = !!storedId || !chapters.value.length || !shouldSave;

    isLoadingBook.value = shouldOpen;
    loadingTitle.value = "Loading Book";
    loadingMessage.value = "Preparing your EPUB file...";
    loadingSubtitle.value = "This may take a moment";
    showLoadingProgress.value = false;

    try {
      if (file.size > MAX_FILE_SIZE) throw new Error("EPUB exceeds the 100 MB limit.");
      if (!validateFile(file, MAX_FILE_SIZE, ALLOWED_TYPES)) {
        throw new Error("Invalid EPUB file type or size");
      }

      loadingMessage.value = "Parsing book metadata...";
      if (sourceUrl) onlineLoadError.value = "";
      const bytes = await file.arrayBuffer();
      const {
        metadata,
        readCover,
        sidebarToc,
        chapterEntries,
        readChapter,
        spineItems: parsedSpineItems,
      } = await parseEpubArchive(bytes);

      if (!chapterEntries.length) throw new Error("No readable chapters");
      let bookId = storedId;
      let preview = null;
      let collectionId = storedId && onlineCollectionFor(storedId);
      if (!bookId) {
        const hash = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");

        bookId = "sha256:" + hash;
        if (!shouldOpen && temporaryBook.value?.id === bookId) {
          // Importing the open preview is equivalent to pressing Add to bookshelf.
          return await saveTemporaryBook();
        }
        // Snapshot local files only on save. A preview can outlive its disk file.
        const getFile = () => sourceUrl ? file : new File([bytes], file.name, { type: file.type });
        const book = { id: bookId, getFile, metadata, readCover, sourceUrl };
        if (shouldSave) {
          collectionId = await addToShelf(book, { opened: shouldOpen });
        } else if (await storage.hasBook(bookId)) {
          collectionId = onlineCollectionFor(bookId);
        } else {
          preview = book;
        }
      }
      if (!shouldOpen) {
        await onSaved?.();
        return true;
      }
      // Keep the old renderer and its scroll position until the replacement is ready.
      flushReadingPosition();
      const position = preview ? null : await getPosition(bookId, metadata);
      if (!preview && (storedId || !shouldSave)) {
        try {
          await storage.updateBook(bookId, { lastOpened: new Date().toISOString() });
        } catch {
          addNotification({ message: "Could not save the last opened time.", type: "error" });
        }
      }
      // Even when reopening the same ID, unmount the old manager before replacing it.
      const replacing = chapters.value.length > 0;
      resetReaderState();
      if (replacing) await nextTick();
      manager.value = createChapterManager(readChapter);
      manager.value.position = position;
      if (!sourceUrl && new URLSearchParams(location.search).has("file")) {
        history.replaceState(null, "", location.pathname + location.hash);
      }
      currentEpubUrl.value = sourceUrl;
      if (sourceUrl || collectionId) {
        downloadableBook.value = { file, title: metadata.title, bookId, collectionId, pending: new Set() };
        if (preview) preview.download = downloadableBook.value;
      }
      temporaryBook.value = preview ? shallowReactive(preview) : null;
      loadingMessage.value = "Rendering chapters...";
      chapters.value = chapterEntries;
      tableOfContents.value = sidebarToc;
      spineItems.value = parsedSpineItems;
      currentChapter.value = chapterEntries[0]?.href || null;
      // A temporary book has no storage key, so it neither restores nor saves progress.
      if (!preview) currentBookKey.value = bookId;
      onOpened(!preview);
      return true;
    } catch (error) {
      console.error("Failed to load EPUB:", error);
      if (sourceUrl) {
        onlineLoadError.value = error?.message || "The file could not be opened as an EPUB";
      }

      addNotification({
        message: error.name === "QuotaExceededError" ? "Insufficient space to save this book." :
          error.message || "Failed to load book. Please check the EPUB file.",
        type: "error",
      });
      return false;
    } finally {
      busy = false;
      isLoadingBook.value = false;
    }
  };

  const loadBookFromUrl = async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      const fileParam = params.get("file");
      if (!fileParam) return;

      // URLSearchParams.get() already decodes the query value.
      const url = fileParam;
      if (!validateURL(url)) throw new Error("Invalid or insecure URL");

      isLoadingBook.value = true;
      loadingTitle.value = "Loading Book";
      loadingMessage.value = "Fetching EPUB file from URL...";
      loadingSubtitle.value = "This may take a moment";

      currentEpubUrl.value = url.startsWith("https://") ? url : null;
      onlineLoadError.value = "";

      const blob = await fetchWithRetry(url, 2, {
        readResponse: response => readLimitedBlob(response),
        onRetry: ({ attempt, total }) => {
          loadingMessage.value = `Connection interrupted; retrying ${attempt}/${total}…`;
          loadingSubtitle.value = "The source server may be temporarily unavailable";
        },
      });

      const opened = await loadEpub(
        new File([blob], remoteFilename(url), { type: "application/epub+zip" }),
        { sourceUrl: currentEpubUrl.value },
      );
      const book = downloadableBook.value;
      if (opened && book && params.get("source") === "https-intercept") {
        // A browser API failure must not turn a successful open into an error.
        const exported = await finishInterception(book, url).catch(console.warn);
        if (exported && downloadableBook.value === book) downloadableBook.value = null;
      }
      if (!opened && !onlineLoadError.value) {
        onlineLoadError.value = "The remote file could not be opened as an EPUB";
      }
    } catch (error) {
      console.error("Error loading book from URL:", error);
      onlineLoadError.value = error?.message || "Could not retrieve this EPUB";
      isLoadingBook.value = false;
      addNotification({
        message: "Failed to load book from URL",
        type: "error",
      });
    }
  };

  return { loadEpub, loadBookFromUrl, saveTemporaryBook, savingBook };
}
