<template>
  <ul class="toc-list">
    <li v-for="(item, index) in items" :key="index" class="toc-item"
        :class="{ expanded: expanded.has(item) }">
      <button
        class="toc-link"
        :class="{
          active: item === active,
          'active-parent': item !== active && activePath.includes(item),
          'has-subitems': item.subitems.length
        }"
        :aria-current="item === active ? 'location' : undefined"
        :aria-expanded="item.subitems.length ? expanded.has(item) : undefined"
        :title="item.label"
        @click.stop="select(item)"
      >
        <span v-if="item.subitems.length" class="expand-icon" @click.stop="$emit('toggle', item)">
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 16 16">
              <path fill-rule="evenodd" d="M4.646 1.646a.5.5 0 0 1 .708 0l6 6a.5.5 0 0 1 0 .708l-6 6a.5.5 0 0 1-.708-.708L10.293 8 4.646 2.354a.5.5 0 0 1 0-.708z"/>
            </svg>
        </span>
        <span class="toc-label">{{ item.label }}</span>
        <span v-if="activePath.includes(item)" class="active-indicator"
              :class="{ 'active-parent-indicator': item !== active }"></span>
      </button>
      <Transition name="expand" @enter="onEnter" @after-enter="el => el.style.height = ''" @leave="onLeave">
        <TocList
          v-if="item.subitems.length && expanded.has(item)"
          class="toc-sublist"
          :items="item.subitems"
          :expanded="expanded"
          :active-path="activePath"
          @toggle="$emit('toggle', $event)"
          @navigate="$emit('navigate', $event)"
        />
      </Transition>
    </li>
  </ul>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({ items: Array, activePath: Array, expanded: Set });
const emit = defineEmits(['toggle', 'navigate']);
const active = computed(() => props.activePath.at(-1));

function select(item) {
  if (item.subitems.length) emit('toggle', item);
  if (item.href) emit('navigate', item.href);
}

function onEnter(el) {
  el.style.height = '0';
  el.style.height = el.scrollHeight + 'px';
}

function onLeave(el) {
  el.style.height = el.scrollHeight + 'px';
  void el.offsetHeight;
  el.style.height = '0';
}
</script>

<style scoped>
  .toc-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .toc-item {
    margin-bottom: 8px;
  }

  .toc-link {
    all: unset;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    color: var(--text-color, #1a1a1a);
    text-decoration: none;
    cursor: pointer;
    font-size: 13px;
    font-weight: 400;
    transition: all 0.2s ease;
    position: relative;
    overflow: hidden;
    width: 100%;
    box-sizing: border-box;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    border-left: 3px solid transparent;
  }

  .toc-link:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }

  .toc-link:hover {
    background-color: var(--link-hover-bg, rgba(16, 185, 129, 0.08));
    color: var(--hover-outline-color, #10b981);
  }

  .toc-link.active {
    background-color: var(--active-bg, rgba(16, 185, 129, 0.12));
    color: var(--hover-outline-color, #10b981);
    font-weight: 500;
    border-left-color: var(--hover-outline-color, #10b981);
  }

  .toc-link.active-parent {
    background-color: var(--active-bg, rgba(16, 185, 129, 0.08));
    color: var(--hover-outline-color, #10b981);
    border-left-color: var(--hover-outline-color, #10b981);
    opacity: 0.92;
  }

  .toc-link.active::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: linear-gradient(180deg, var(--hover-outline-color, #10b981), var(--accent-color, #059669));
  }

  .toc-link.has-subitems {
    font-weight: 600;
  }

  .toc-link.has-subitems:not(.active) {
    /* Parent entries are navigable now, so keep pointer cursor for discoverability. */
    cursor: pointer;
  }

  .toc-link.has-subitems:not(.active):hover {
    background-color: var(--link-hover-bg, rgba(16, 185, 129, 0.05));
    color: var(--text-color, #1a1a1a);
  }

  .expand-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    transition: transform 0.3s ease;
    cursor: pointer;
    padding: 2px;
    border-radius: 3px;
    margin-left: -2px;
  }

  .expand-icon:hover {
    background-color: var(--expand-icon-hover, rgba(16, 185, 129, 0.1));
  }

  .toc-item.expanded > .toc-link > .expand-icon {
    transform: rotate(90deg);
  }

  .toc-label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .active-indicator {
    display: inline-block;
    width: 8px;
    height: 8px;
    background: var(--hover-outline-color, #10b981);
    border-radius: 50%;
    flex-shrink: 0;
    animation: pulse 2s ease-in-out infinite;
    box-shadow: 0 0 6px rgba(16, 185, 129, 0.6);
  }

  .active-parent-indicator {
    width: 6px;
    height: 6px;
    opacity: 0.8;
    box-shadow: 0 0 4px rgba(16, 185, 129, 0.4);
    animation: none;
  }

  @keyframes pulse {
    0%, 100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.6;
      transform: scale(0.95);
    }
  }

  .toc-sublist {
    list-style: none;
    padding: 0;
    margin: 5px 0 0;
    padding-left: 15px;
    overflow: hidden;
    transition: height 0.3s ease;
  }

  .toc-sublist .toc-link {
    padding-left: 40px;
    font-size: 12px;
    border-left: 3px solid transparent;
  }

  .toc-sublist .toc-link:hover {
    background-color: var(--link-hover-bg, rgba(16, 185, 129, 0.06));
  }

  .toc-sublist .toc-link.active {
    background-color: var(--active-bg, rgba(16, 185, 129, 0.1));
    border-left-color: var(--hover-outline-color, #10b981);
  }

  /* Expand/collapse animation */
  .expand-enter-active, .expand-leave-active {
    transition: height 0.3s ease;
    overflow: hidden;
  }

  .expand-enter-from, .expand-leave-to {
    height: 0 !important;
    overflow: hidden;
  }


  .toc-sublist > .toc-item {
    margin-bottom: 5px;
  }
</style>
