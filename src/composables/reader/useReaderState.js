import { ref, shallowRef, computed } from "vue";
import { useReaderSettings } from "./useReaderSettings.js";

export function useReaderState() {
  const sidebarOpen = ref(false);
  const currentPage = ref(0);
  const totalPages = ref(100);
  const preferences = useReaderSettings();
  const { zoomLevel, fontSize } = preferences;

  const bookContent = ref(null);
  const tableOfContents = ref([]);
  const chapters = shallowRef([]);
  const manager = shallowRef(null);
  const spineItems = ref([]);
  const currentChapter = ref(null);
  const downloadableBook = shallowRef(null);
  const temporaryBook = shallowRef(null);
  const currentEpubUrl = ref(null);
  const onlineLoadError = ref("");
  const currentBookKey = ref(null);

  const isDragging = ref(false);
  const isLoadingBook = ref(false);
  const loadingTitle = ref("Loading Book");
  const loadingMessage = ref("Please wait while we prepare your book...");
  const loadingSubtitle = ref("This may take a moment");
  const showLoadingProgress = ref(false);
  const loadingProgress = ref(0);

  const isBookLoaded = computed(() => chapters.value.length > 0);

  const resetReaderState = () => {
    manager.value?.dispose();
    manager.value = null;
    downloadableBook.value = null;
    temporaryBook.value = null;
    chapters.value = [];
    tableOfContents.value = [];
    spineItems.value = [];
    currentChapter.value = null;
    currentPage.value = 0;
    currentBookKey.value = null;
  };

  return {
    ...preferences,
    sidebarOpen,
    currentPage,
    totalPages,
    zoomLevel,
    fontSize,
    bookContent,
    tableOfContents,
    chapters,
    spineItems,
    currentChapter,
    downloadableBook,
    temporaryBook,
    currentEpubUrl,
    onlineLoadError,
    currentBookKey,
    isDragging,
    isLoadingBook,
    loadingTitle,
    loadingMessage,
    loadingSubtitle,
    showLoadingProgress,
    loadingProgress,
    isBookLoaded,
    manager,
    resetReaderState,
  };
}
