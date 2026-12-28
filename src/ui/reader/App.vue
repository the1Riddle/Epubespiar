<template>
  <loading-page
    v-if="isLoadingBook"
    :title="loadingTitle"
    :message="loadingMessage"
    :subtitle="loadingSubtitle"
    :showProgress="showLoadingProgress"
    :progress="loadingProgress"
  />

  <div
    v-else
    class="epub-reader"
    @dragover.prevent="handleDragEnter"
    @dragenter.prevent="handleDragEnter"
    @dragleave.prevent="handleDragLeave"
    @drop.prevent="handleDrop"
  >
    <header-toolbar
      ref="headerToolbar"
      :paged="layout !== 'continuous'"
      @toggle-layout="toggleLayout"
      :currentPage="currentPage"
      :totalPages="totalPages"
      :isBookLoaded="isBookLoaded"
      :can-download="!!downloadableBook"
      :fontSize="fontSize"
      :zoomLevel="zoomLevel"
      :showInlineControls="showInlineControls"
      :currentChapterTitle="currentChapterTitle"
      @toggle-settings="toggleSettings"
      @toggle-bookshelf="toggleBookshelf"
      @toggle-sidebar="toggleSidebar"
      @scroll-up="scrollUp"
      @scroll-down="scrollDown"
      @zoom-in="zoomIn"
      @zoom-out="zoomOut"
      @zoom-change="changeZoom"
      @font-size-change="changeFontSize"
      @file-selected="loadEpub"
      @toggle-fullscreen="toggleFullscreen"
      @download-epub="downloadEpub"
      :download-pending="downloadPending"
      :download-delayed="downloadDelayed"
    />

    <bookshelf-sidebar :isOpen="bookshelfOpen" :books="shelfBooks" :isBookLoaded="isBookLoaded" @close="bookshelfOpen = false" @file-upload="file => loadEpub(file)" @book-select="openShelfBook" @book-deleted="onBookDeleted" />
    <div class="main-content">
      <div
        v-if="!isBookLoaded && onlineLoadError && currentEpubUrl"
        class="online-load-recovery"
        role="alert"
      >
        <strong>Couldn't open this online EPUB</strong>
        <p>{{ onlineLoadError }}</p>
        <div class="online-load-actions">
          <button type="button" @click="retryOnlineBook">Retry preview</button>
          <button v-if="canRecoverDownload" type="button" @click="downloadEpub" :disabled="downloadPending">
            {{ downloadPending ? 'Waiting for browser…' : 'Download with browser' }}
          </button>
        </div>
      </div>
      <div
        v-if="sidebarOpen"
        class="sidebar-backdrop"
        @click="toggleSidebar"
      ></div>

      <sidebar-component
        :isOpen="sidebarOpen"
        :toc="tableOfContents"
        :currentChapter="currentChapter"
        @navigate="navigateToLocation"
        @close-book="handleCloseBook"
      />

      <component :is="renderer"
        :key="currentBookKey"
        v-bind="layout === 'continuous' ? {} : { layout, pageTransition }"
        ref="bookContent"
        :isLoading="false"
        :isBookLoaded="isBookLoaded"
        :zoomLevel="zoomLevel"
        :fontSize="fontSize"
        :fontWeight="fontWeight"
        :fontFamily="fontFamily"
        :chapters="chapters"
        :manager="manager" :full-book="fullBook"
        @content-scroll="handleContentScroll"
        @navigate-internal="handleInternalNavigation"
      />
    </div>
    <reader-settings v-if="settingsOpen && isBookLoaded" @close="settingsOpen = false"
      v-model:fontSize="fontSize" v-model:zoomLevel="zoomLevel"
      v-model:fontWeight="fontWeight" v-model:fontFamily="fontFamily"
      :layout="layout" @change-layout="changeLayout" v-model:pageTransition="pageTransition"
      v-model:fullBook="fullBook" v-model:showInlineControls="showInlineControls" />
  </div>
</template>

<script>
import { computed, ref, shallowRef, onMounted, onUnmounted } from 'vue';
import BookshelfSidebar from './components/BookshelfSidebar.vue';
import useBookStorage from '../../composables/useBookStorage.js';
import HeaderToolbar from './components/HeaderToolbar.vue';
import SidebarComponent from './components/SidebarComponent.vue';
import { useReadingMode } from '../../composables/reader/useReadingMode.js';
import EpubRenderer from './components/EpubRenderer.vue';
import LoadingPage from './components/LoadingPage.vue';
import ReaderSettings from './components/ReaderSettings.vue';
import useNotification from '../../composables/useNotification.js';
import { useBookLoader } from '../../composables/reader/useBookLoader.js';
import { useReaderInteractions } from '../../composables/reader/useReaderInteractions.js';
import { useReaderNavigation } from '../../composables/reader/useReaderNavigation.js';
import { useReadingPosition } from '../../composables/reader/useReadingPosition.js';
import { useReaderState } from '../../composables/reader/useReaderState.js';
import { readerDefaults, readerLimits } from '../../composables/reader/useReaderSettings.js';
import { isReaderTypingEvent, useReaderShortcuts } from '../../composables/reader/useReaderShortcuts.js';
import { observeOnlineBookDownloads } from '../../services/epubProcesor/onlineBookDownloads.js';
import { saveOpenBook, downloadOriginalSource } from '../../services/epubProcesor/downloadEpub.js';

export default {
  components: {
    BookshelfSidebar, HeaderToolbar,
    SidebarComponent,
    LoadingPage, ReaderSettings
  },
  setup() {
    const { addNotification } = useNotification();
    const readerState = useReaderState();
    const { renderer, mode, selectMode } = useReadingMode(EpubRenderer, readerState.currentBookKey);
    const fullBook = ref(false);
    const settingsOpen = ref(false);
    const headerToolbar = ref(null);
    const downloadPending = ref(false);
    const downloadDelayed = ref(false);
    let downloadDelayTimer = null;
    const {
      sidebarOpen, currentPage, totalPages, zoomLevel,
      fontSize, fontWeight, fontFamily, showInlineControls, settingsReady, bookContent, tableOfContents,
      chapters, spineItems, currentChapter, downloadableBook, currentEpubUrl, onlineLoadError,
      currentBookKey, isDragging, isLoadingBook,
      loadingTitle, loadingMessage, loadingSubtitle,
      showLoadingProgress, loadingProgress, isBookLoaded,
      manager, resetReaderState
    } = readerState;

    const { pageLayout: preferredLayout, pageTransition } = readerState;
    const pageLayout = ref(preferredLayout.value);
    const layout = computed(() => mode.value === 'continuous' ? 'continuous' : pageLayout.value);
    const toggleLayout = () => changeLayout(mode.value === 'paged' ? 'continuous' : pageLayout.value);
    async function changeLayout(value, restoring = false) {
      const session = manager.value;
      if (!session) return;
      if (!restoring) session.position = bookContent.value?.position?.() ?? session.position;
      try {
        if (value === 'continuous') await selectMode('continuous');
        else {
          pageLayout.value = value;
          if (!restoring) preferredLayout.value = value;
          if (mode.value !== 'paged') await selectMode('paged');
        }
      } catch {
        addNotification({ type: 'error', message: 'Could not load paged reading. Please try again.' });
      }
    }

    const currentChapterTitle = computed(() => {
      const href = currentChapter.value?.split('#')[0];
      return chapters.value.find(chapter => chapter.href.split('#')[0] === href)?.title || '';
    });

    const navigation = useReaderNavigation({
      bookContent,
      chapters,
      currentChapter,
      sidebarOpen
    });

    const readingPosition = useReadingPosition({
      currentBookKey,
      chapters,
      bookContent
    });

    const bookshelfOpen = ref(false);
    const shelfBooks = shallowRef([]);
    const storage = useBookStorage();
    // Refresh after writes, not while animating an unchanged library.
    const shelfChannel = typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('epub-reader-library') : null;
    let shelfDirty = true;
    let revision = 0;
    const refreshShelf = async () => {
      const request = ++revision;
      shelfDirty = false;
      try {
        const books = await storage.getAllBooks();
        if (request === revision) shelfBooks.value = books;
      } catch {
        if (request !== revision) return;
        shelfDirty = true;
        addNotification({ message: 'Could not load library', type: 'error' });
      }
    };
    const shelfChanged = () => {
      shelfChannel?.postMessage('changed');
      return refreshShelf();
    };
    if (shelfChannel) {
      shelfChannel.onmessage = () => {
        shelfDirty = true;
        if (bookshelfOpen.value) refreshShelf();
      };
    }
    const openLibrary = () => {
      bookshelfOpen.value = true;
      sidebarOpen.value = false;
      if (shelfDirty || !shelfChannel) refreshShelf();
    };
    const toggleBookshelf = () => {
      if (bookshelfOpen.value) bookshelfOpen.value = false;
      else openLibrary();
    };
    const openShelfBook = async book => {
      try {
        const saved = await storage.getBook(book.id);
        if (!saved?.file) throw new Error('Missing book');
        await loader.loadEpub(new File([saved.file], saved.file.name || 'book.epub', {type:'application/epub+zip'}), { storedId: book.id });
      } catch { addNotification({message:'Could not open saved book', type:'error'}); }
    };
    const loader = useBookLoader({
      onSaved: shelfChanged,
      onOpened: async saved => {
        pageLayout.value = preferredLayout.value;
        if (saved?.readingMode === 'paged' && ['auto', 'single', 'spread'].includes(saved.layout)) {
          await changeLayout(saved.layout, true);
        }
        bookshelfOpen.value = false;
        // Opening a saved book also changes lastOpened and the Recents order.
        shelfChanged();
      },
      persistReadingPosition: readingPosition.persistReadingPosition,
      refs: {
        isLoadingBook, loadingTitle, loadingMessage,
        loadingSubtitle, showLoadingProgress, downloadableBook, currentEpubUrl,
        currentBookKey, chapters, tableOfContents,
        currentChapter, spineItems, onlineLoadError
      },
      addNotification,
      resetReaderState,
      manager,
      restoreReadingPosition: readingPosition.restoreReadingPosition
    });

    const interactions = useReaderInteractions({
      loadEpub: loader.loadEpub,
      addNotification,
      schedulePersistReadingPosition: readingPosition.schedulePersistReadingPosition,
      chapters,
      currentChapter,
      currentPage,
      isDragging
    });

    const toggleSidebar = () => {
      sidebarOpen.value = !sidebarOpen.value;
      if (sidebarOpen.value) bookshelfOpen.value = false;
    };

    const toggleSettings = () => {
      settingsOpen.value = !settingsOpen.value;
    };

    const handleCloseBook = () => {
      settingsOpen.value = false;
      readingPosition.dispose();
      resetReaderState();
      openLibrary();
      currentEpubUrl.value = null;
      onlineLoadError.value = '';
      
      const homeUrl = `${window.location.pathname}${window.location.hash || ''}`;
      window.history.replaceState({}, '', homeUrl);
    };

    const onBookDeleted = id => {
      if (currentBookKey.value === id) {
        currentBookKey.value = null;
        handleCloseBook();
      }
      shelfChanged();
    };

    const zoomIn = () => {
      zoomLevel.value = Math.min(Number((zoomLevel.value + readerLimits.zoomLevel.step).toFixed(2)), readerLimits.zoomLevel.max);
    };

    const zoomOut = () => {
      zoomLevel.value = Math.max(Number((zoomLevel.value - readerLimits.zoomLevel.step).toFixed(2)), readerLimits.zoomLevel.min);
    };

    const changeZoom = (value) => {
      zoomLevel.value = value === 'auto' ? 1 : parseInt(value, 10) / 100;
    };

    const changeFontSize = (value) => {
      fontSize.value = parseInt(value, 10);
    };

    const toggleFullscreen = () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen();
      } else {
        document.exitFullscreen();
      }
    };

    const canRecoverDownload = computed(() => {
      const params = new URLSearchParams(window.location.search);
      return !isBookLoaded.value && !!onlineLoadError.value && !!currentEpubUrl.value &&
        params.get('source') === 'https-intercept' && params.get('file') === currentEpubUrl.value;
    });

    const downloadEpub = async () => {
      if (downloadPending.value) return;
      const url = currentEpubUrl.value;
      const book = downloadableBook.value;
      if (!book && !canRecoverDownload.value) return;

      downloadPending.value = true;
      downloadDelayed.value = false;
      // Do not animate the normal, near-instant browser handoff.
      downloadDelayTimer = setTimeout(() => {
        if (downloadPending.value) downloadDelayed.value = true;
      }, 3000);
      try {
        const result = book ? await saveOpenBook(book) : await downloadOriginalSource(url);
        if (result.status === 'waiting') {
          addNotification({
            message: 'The browser accepted the download but is still waiting for data. Check Downloads for its status.',
            type: 'info',
            timeout: 9000,
          });
        } else {
          addNotification({
            message: result.status === 'requested' ? 'Request handed to the browser.' : 'Download started in your browser.',
            type: 'success',
          });
        }
      } catch (error) {
        console.error('Browser EPUB download failed:', error);
        addNotification({
          message: `EPUB download failed: ${error?.message || 'network error'}`,
          type: 'error',
          timeout: 8000,
        });
      } finally {
        clearTimeout(downloadDelayTimer);
        downloadDelayTimer = null;
        downloadPending.value = false;
        downloadDelayed.value = false;
      }
    };

    // Include legacy library overlays as well as native/accessible dialogs.
    const shortcutsBlocked = binding => {
      // Esc must never dismiss reader panels; it only exits fullscreen.
      if (binding?.action === 'exitFullscreen') return false;
      if (isLoadingBook.value) return true;
      // Repeating Ctrl+F9 must work from inside the settings dialog.
      if (settingsOpen.value) return binding?.action !== 'openSettings';
      // Nested collection dialogs still protect their form shortcuts.
      return !!document.querySelector(
        'dialog[open], [role="dialog"], [role="alertdialog"], .dialog-overlay'
      );
    };
    const canAdjustBook = () => isBookLoaded.value && !bookshelfOpen.value;
    const adjustFont = direction => {
      const { min, max, step } = readerLimits.fontSize;
      fontSize.value = Math.max(min, Math.min(max, fontSize.value + direction * step));
    };
    useReaderShortcuts({
      isBlocked: shortcutsBlocked,
      hasSelection: event => {
        const roots = (event.composedPath?.() || []).map(element => element?.getRootNode?.());
        return [document, ...roots].some(root => root?.getSelection?.()?.toString().length > 0);
      },
      actions: {
        toggleLayout: { enabled: canAdjustBook, run: toggleLayout },
        openSettings: {
          enabled: () => isBookLoaded.value && !bookshelfOpen.value,
          allowWhenTyping: () => settingsOpen.value,
          run: toggleSettings
        },
        openToc: {
          enabled: () => isBookLoaded.value,
          allowWhenTyping: () => sidebarOpen.value,
          run: toggleSidebar
        },
        openLibrary: {
          allowWhenTyping: () => bookshelfOpen.value,
          run: toggleBookshelf
        },
        openBook: { enabled: () => !!headerToolbar.value, run: () => headerToolbar.value.openFilePicker() },
        closeBook: { enabled: () => isBookLoaded.value, run: handleCloseBook },
        zoomOut: { enabled: canAdjustBook, run: zoomOut },
        zoomIn: { enabled: canAdjustBook, run: zoomIn },
        resetZoom: { enabled: canAdjustBook, run: () => { zoomLevel.value = readerDefaults.zoomLevel; } },
        fontSmaller: { enabled: canAdjustBook, run: () => adjustFont(-1) },
        fontLarger: { enabled: canAdjustBook, run: () => adjustFont(1) },
        resetFont: { enabled: canAdjustBook, run: () => { fontSize.value = readerDefaults.fontSize; } },
        exitFullscreen: {
          enabled: () => !!document.fullscreenElement,
          allowWhenTyping: true,
          run: () => document.exitFullscreen()
        },
      },
    });

    const handleKeyUp = (event) => {
      if (shortcutsBlocked() || bookshelfOpen.value || isReaderTypingEvent(event)
        || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      if (event.key === 'ArrowLeft') navigation.scrollUp();
      if (event.key === 'ArrowRight') navigation.scrollDown();
    };

    let touchStartX = 0;
    let touchStartY = 0;

    const handleTouchStart = (event) => {
      if (settingsOpen.value || mode.value === 'paged') return;
      touchStartX = event.touches[0].clientX;
      touchStartY = event.touches[0].clientY;
    };

    const handleTouchEnd = (event) => {
      if (settingsOpen.value || mode.value === 'paged') return;
      const deltaX = event.changedTouches[0].clientX - touchStartX;
      const deltaY = event.changedTouches[0].clientY - touchStartY;
      if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 50) {
        if (deltaX > 0) navigation.scrollUp();
        else navigation.scrollDown();
      }
    };

    const stopObservingDownloads = observeOnlineBookDownloads((globalThis.browser ?? globalThis.chrome)?.downloads);
    onMounted(() => {
      window.addEventListener('pagehide', readingPosition.persistReadingPosition);
      document.addEventListener('keyup', handleKeyUp);
      window.addEventListener('touchstart', handleTouchStart, { passive: true });
      window.addEventListener('touchend', handleTouchEnd, { passive: true });
      refreshShelf();
      bookshelfOpen.value = !new URLSearchParams(window.location.search).has('file')
        && localStorage.getItem('reader-has-imported') === 'true';
      settingsReady.then(() => loader.loadBookFromUrl());
    });
    onUnmounted(() => {
      stopObservingDownloads();
      shelfChannel?.close();
      window.removeEventListener('pagehide', readingPosition.persistReadingPosition);
      document.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchend', handleTouchEnd);
      readingPosition.dispose();
      clearTimeout(downloadDelayTimer);
      manager.value?.dispose();
    });

    return {
      renderer, layout, changeLayout, toggleLayout, pageTransition, headerToolbar,
      bookshelfOpen, shelfBooks, toggleBookshelf, toggleSettings, openShelfBook, onBookDeleted,
      sidebarOpen, currentPage, totalPages,
      settingsOpen, fontWeight, fontFamily, showInlineControls, currentChapterTitle,
      zoomLevel, fontSize, bookContent, tableOfContents,
      currentChapter, chapters, currentEpubUrl, onlineLoadError,
      downloadableBook, canRecoverDownload,
      retryOnlineBook: loader.loadBookFromUrl,
      manager, fullBook, currentBookKey,
      isLoadingBook, loadingTitle, loadingMessage,
      loadingSubtitle, showLoadingProgress,
      loadingProgress, isBookLoaded, toggleSidebar,
      scrollUp: navigation.scrollUp,
      scrollDown: navigation.scrollDown,
      zoomIn, zoomOut,
      changeZoom, changeFontSize,
      loadEpub: loader.loadEpub, handleCloseBook,
      navigateToLocation: navigation.navigateToLocation,
      handleInternalNavigation: navigation.handleInternalNavigation,
      handleContentScroll: interactions.handleContentScroll,
      handleDragEnter: interactions.handleDragEnter,
      handleDragLeave: interactions.handleDragLeave,
      handleDrop: interactions.handleDrop,
      toggleFullscreen, downloadEpub, downloadPending, downloadDelayed, isDragging, spineItems
    };
  }
};
</script>

<style scoped>
.epub-reader {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
}


.online-load-recovery {
  position: absolute;
  z-index: 45;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  box-sizing: border-box;
  width: min(430px, calc(100% - 24px));
  padding: 16px;
  border: 1px solid var(--border-color, #d1d5db);
  border-radius: 10px;
  background: var(--toolbar-bg-color, #fff);
  color: var(--text-color, #242424);
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.12);
}

.online-load-recovery p {
  margin: 8px 0 14px;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.online-load-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.online-load-actions button {
  border: 1px solid var(--hover-outline-color, #10b981);
  border-radius: 6px;
  padding: 8px 12px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.online-load-actions button:disabled {
  opacity: 0.5;
  cursor: progress;
}

.main-content {
  display: flex;
  flex: 1;
  overflow: hidden;
  position: relative;
}

.sidebar-backdrop {
  position: fixed;
  top: 36px;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.2);
  z-index: 50;
  animation: fadeIn 0.3s ease;
}

@keyframes fadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@media print {
  .epub-reader, .main-content {
    display: block;
    height: auto;
    overflow: visible;
  }
  .main-content > :not(.epub-renderer), .epub-reader > :not(.main-content) {
    display: none;
  }
}
</style>
