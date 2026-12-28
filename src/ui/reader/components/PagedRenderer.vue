<template>
  <div ref="viewport" class="paged-viewport">
    <slot :width="width" :height="height" :stride="width >= 900 ? 2 : 1" />
  </div>
</template>

<script>
// Keep the continuous reader mounted until the page provider is implemented.
export const paginationReady = false;
</script>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';

const viewport = ref(null);
const width = ref(0);
const height = ref(0);
let observer;
onMounted(() => {
  observer = new ResizeObserver(([{ contentRect }]) => {
    width.value = Math.floor(contentRect.width);
    height.value = Math.floor(contentRect.height);
  });
  observer.observe(viewport.value);
});
onBeforeUnmount(() => observer?.disconnect());
defineExpose({ getContentElement: () => viewport.value });
</script>

<style scoped>
.paged-viewport {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
