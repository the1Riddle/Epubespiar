<template>
    <div class="sidebar" :inert="!isOpen" :class="{ open: isOpen, resizing: isResizing }" :style="{ width: sidebarSize === null ? undefined : `${sidebarSize}px` }">
      <div class="sidebar-header">
        <h3>Table of Contents</h3>
      </div>
      <div class="sidebar-resizer" @pointerdown="startResizing" @pointermove="onPointerMove" @pointerup="stopResizing" @pointercancel="stopResizing" @lostpointercapture="stopResizing"></div>
      <div class="sidebar-content" ref="contentContainer">
        <div class="toc-wrapper">
          <TocList
            :items="toc"
            :expanded="expandedItems"
            :active-path="activePath"
            @toggle="toggleExpanded"
            @navigate="$emit('navigate', $event)"
          />

          <!-- Empty state -->
          <div v-if="toc.length === 0" class="empty-state">
            <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" fill="currentColor" viewBox="0 0 16 16">
              <path d="M1 2.5A2.5 2.5 0 0 1 3.5 0h8A2.5 2.5 0 0 1 14 2.5v11a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 1 13.5v-11zM3.5 1A1.5 1.5 0 0 0 2 2.5v11A1.5 1.5 0 0 0 3.5 15h8a1.5 1.5 0 0 0 1.5-1.5v-11A1.5 1.5 0 0 0 11.5 1h-8z"/>
            </svg>
            <p>No table of contents</p>
          </div>
        </div>

        <!-- Footer with Close Book button -->
        <div class="sidebar-footer">
          <button class="close-book-btn" @click="$emit('closeBook')">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
              <path d="M8.5 10c-.276 0-.5-.448-.5-1s.224-1 .5-1 .5.448.5 1-.224 1-.5 1z"/>
              <path d="M10.828.122A.5.5 0 0 1 11 .5V1h.5A1.5 1.5 0 0 1 13 2.5V15h1.5a.5.5 0 0 1 0 1h-13a.5.5 0 0 1 0-1H3V1.5a.5.5 0 0 1 .43-.495l7-1a.5.5 0 0 1 .398.117zM11.5 2H11v13h1V2.5a.5.5 0 0 0-.5-.5zM4 1.934V15h6V1.077l-6 .857z"/>
            </svg>
            <span>Close Book</span>
          </button>
        </div>
      </div>
    </div>
  </template>
  
  <script>
  import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';

  import TocList from './TocList.vue';

  // TOC anchors are URL-encoded, while reader navigation stores decoded IDs.
  function matchesTarget(href, target) {
    if (!href) return false;
    if (href === target) return true;
    try {
      const decoded = decodeURIComponent(href);
      return decoded === target || decoded === decodeURIComponent(target);
    } catch {
      return false;
    }
  }

  function findPath(items, matches) {
    for (const item of items) {
      if (matches(item.href)) return [item];
      const path = findPath(item.subitems, matches);
      if (path) return [item, ...path];
    }
  }

  export default {
    components: { TocList },
    props: {
      isOpen: {
        type: Boolean,
        default: false
      },
      toc: {
        type: Array,
        default: () => []
      },
      currentChapter: {
        type: String,
        default: null
      }
    },
    emits: ['navigate', 'closeBook'],
    setup(props) {
      const expandedItems = ref(new Set());
      const contentContainer = ref(null);
      const isResizing = ref(false);
      const sidebarSize = ref(null);
      let startX = 0;
      let startWidth = 0;
      let resizeHandle = null;
      let activePointerId = null;
      let previousUserSelect = '';

      const onPointerMove = (e) => {
        if (!isResizing.value || e.pointerId !== activePointerId) return;
        const sidebar = resizeHandle.parentElement;
        const configuredMax = parseFloat(getComputedStyle(sidebar).getPropertyValue('--sidebar-width')) || 480;
        const max = Math.min(configuredMax, document.documentElement.clientWidth);
        const min = Math.min(240, max);
        sidebarSize.value = Math.min(max, Math.max(min, startWidth + e.clientX - startX));
      };

      const stopResizing = (e) => {
        if (!isResizing.value || (e?.pointerId !== undefined && e.pointerId !== activePointerId)) return;
        isResizing.value = false;
        document.body.style.userSelect = previousUserSelect;
        if (resizeHandle?.hasPointerCapture(activePointerId)) {
          resizeHandle.releasePointerCapture(activePointerId);
        }
        resizeHandle = null;
        activePointerId = null;
      };

      const startResizing = (e) => {
        if (!props.isOpen || isResizing.value || !e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        resizeHandle = e.currentTarget;
        activePointerId = e.pointerId;
        startX = e.clientX;
        startWidth = resizeHandle.parentElement.getBoundingClientRect().width;
        previousUserSelect = document.body.style.userSelect;
        document.body.style.userSelect = 'none';
        isResizing.value = true;
        resizeHandle.setPointerCapture(activePointerId);
      };

      watch(() => props.isOpen, (isOpen) => {
        if (!isOpen) stopResizing();
      });
      onBeforeUnmount(() => stopResizing());

      const activePath = computed(() => {
        if (!props.isOpen || !props.currentChapter) return [];
        const file = props.currentChapter.split('#')[0];
        return findPath(props.toc, href => matchesTarget(href, props.currentChapter))
          || findPath(props.toc, href => matchesTarget(href.split(/[?#]/)[0], file))
          || [];
      });

      const toggleExpanded = (item) => {
        if (!expandedItems.value.delete(item)) expandedItems.value.add(item);
      };

      watch(() => props.toc, (items) => {
        expandedItems.value = new Set(items.slice(0, 1));
      }, { immediate: true });

      watch(activePath, async (path) => {
        if (!path.length) return;
        for (const item of path) {
          if (item.subitems.length) expandedItems.value.add(item);
        }
        await nextTick();
        const container = contentContainer.value;
        const link = container?.querySelector('.toc-link.active');
        if (link) {
          container.scrollTo({
            top: link.offsetTop - (container.clientHeight - link.offsetHeight) / 2,
            behavior: 'smooth'
          });
        }
      }, { immediate: true });

      return {
        expandedItems,
        activePath,
        toggleExpanded,
        contentContainer,
        sidebarSize,
        isResizing,
        onPointerMove,
        startResizing,
        stopResizing
      };
    }
  }
  </script>
  
  <style scoped>
  .sidebar {
    width: var(--sidebar-size, 240px);
    min-width: min(240px, 100vw);
    max-width: min(var(--sidebar-width, 480px), 100vw);
    background-color: var(--sidebar-bg-color, #d4d4d7);
    height: 100%;
    position: fixed;
    left: 0;
    top: 36px; /* Height of header toolbar */
    transform: translateX(-100%);
    transition: transform 0.35s cubic-bezier(0.4, 0, 0.2, 1), 
                box-shadow 0.35s cubic-bezier(0.4, 0, 0.2, 1);
    z-index: 100;
    border-right: 2px solid var(--toolbar-sp-color, #6a666687);
    box-shadow: none;
    display: flex;
    flex-direction: column;
    overflow: hidden; /* Change from overflow-y: auto to hidden */
  }

  .sidebar-resizer {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    touch-action: none;
    background: transparent;
    z-index: 2;
  }

  .sidebar.resizing {
    user-select: none;
  }

  .sidebar.open {
    transform: translateX(0);
    box-shadow: 2px 0 8px rgba(0, 0, 0, 0.15);
  }
  
  .sidebar-header {
    padding: 6px;
    background-color: var(--toolbar-bg-color);
    border-bottom: 2px solid var(--toolbar-sp-color, #6a666687);
    position: sticky;
    top: 0;
    z-index: 1;
    flex-shrink: 0; /* Prevent header from shrinking */
  }
  
  .sidebar-header h3 {
    margin: 0;
    font-size: 14px;
    color: var(--text-color, black);
  }
  
  .sidebar-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    min-height: 0; /* Important for flex child to respect parent constraints */
    scrollbar-width: thin;
    scrollbar-color: rgba(128, 128, 128, 0.4) transparent;
  }

  /* Webkit scrollbar styling for sidebar-content */
  .sidebar-content::-webkit-scrollbar {
    width: 6px;
  }

  .sidebar-content::-webkit-scrollbar-track {
    background: transparent;
  }

  .sidebar-content::-webkit-scrollbar-thumb {
    background: rgba(128, 128, 128, 0.4);
    border-radius: 3px;
  }

  .sidebar-content::-webkit-scrollbar-thumb:hover {
    background: rgba(128, 128, 128, 0.6);
  }

  .toc-wrapper {
    flex: 1;
    padding: 10px 0;
  }

  .sidebar-footer {
    padding: 16px;
    padding-bottom: 50px;
    border-top: 1px solid var(--toolbar-sp-color, #6a666687);
    flex-shrink: 0; /* Prevent footer from shrinking */
    background-color: var(--sidebar-bg-color, #d4d4d7); /* Match sidebar background */
  }

  .close-book-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    padding: 10px 16px;
    background-color: var(--close-btn-bg, #f3f4f6);
    color: var(--close-btn-color, #4b5563);
    border: 1px solid var(--close-btn-border, #e5e7eb);
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.2s ease;
  }

  .close-book-btn:hover {
    background-color: var(--close-btn-hover-bg, #e5e7eb);
    border-color: var(--close-btn-hover-border, #d1d5db);
  }

  .close-book-btn:active {
    transform: scale(0.98);
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 40px 20px;
    color: var(--text-color-secondary, #666);
    opacity: 0.6;
  }

  .empty-state svg {
    opacity: 0.5;
  }

  .empty-state p {
    margin: 0;
    font-size: 13px;
    text-align: center;
  }
  
  @media (max-width: 767px) {
    .sidebar {
      width: 240px;
    }
  }

  @media (min-width: 768px) {
    .sidebar {
      width: 270px;
    }
  }

  @media (max-width: 480px) {
    .sidebar {
      top: 32px;
    }
  }


  

</style>
