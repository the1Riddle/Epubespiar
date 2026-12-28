import { computed, shallowRef, watch } from 'vue';

const loadPaged = () => import('../../ui/reader/components/PagedRenderer.vue');

// Load before replacing a working renderer. A pending import must not switch
// a different book, or override a newer request for continuous reading.
export function useReadingMode(continuous, bookKey, load = loadPaged) {
  const paged = shallowRef(null);
  const renderer = computed(() => paged.value ?? continuous);
  const mode = computed(() => paged.value ? 'paged' : 'continuous');
  let request = 0;

  function reset() {
    request++;
    paged.value = null;
  }

  watch(bookKey, reset, { flush: 'sync' });

  async function selectMode(next) {
    if (next === 'continuous') {
      reset();
      return true;
    }
    if (next !== 'paged' || !bookKey.value) return false;
    const id = ++request;
    const module = await load();
    if (id !== request || !module.paginationReady) return false;
    paged.value = module.default;
    return true;
  }

  return { mode, renderer, selectMode };
}
