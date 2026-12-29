import { shallowRef } from "vue";
import { savePosition } from "../../services/library/bookData.js";

export function useReadingPosition({ currentBookKey, bookContent }) {
  let persistTimer = null;
  const failedPosition = shallowRef(null);

  const persistReadingPosition = async (bookId = currentBookKey.value, snapshot) => {
    if (!bookId) return;
    const position = snapshot ?? bookContent.value?.position?.();
    if (!position) return;
    try {
      await savePosition(bookId, { ...position, timestamp: Date.now() });
      if (failedPosition.value?.bookId === bookId) failedPosition.value = null;
      return true;
    } catch {
      // Keep just the bookmark so a retry never needs to import the EPUB again.
      failedPosition.value = { bookId, position };
      return false;
    }
  };

  const retryPosition = () => {
    const { bookId, position } = failedPosition.value;
    return persistReadingPosition(bookId, bookId === currentBookKey.value ? undefined : position);
  };

  const schedulePersistReadingPosition = () => {
    if (!currentBookKey.value) return;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistReadingPosition, 700);
  };

  const dispose = () => {
    clearTimeout(persistTimer);
    persistReadingPosition();
  };

  return { persistReadingPosition, schedulePersistReadingPosition, failedPosition, retryPosition, dispose };
}
