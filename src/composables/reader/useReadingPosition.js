import { onBeforeUnmount, shallowRef } from "vue";
import { checkpoint, savePosition } from "../../services/library/bookData.js";

export function useReadingPosition({ currentBookKey, bookContent }) {
  let timer, changedAt, pending;
  const failedPosition = shallowRef(null);

  const persistReadingPosition = async (bookId, snapshot, timestamp = Date.now()) => {
    if (!bookId || !snapshot) return;
    const write = { bookId, position: { ...snapshot, timestamp } };
    pending = write;
    try {
      await savePosition(bookId, write.position);
      if (failedPosition.value?.bookId === bookId) failedPosition.value = null;
      return true;
    } catch {
      failedPosition.value = write;
      return false;
    } finally {
      if (pending === write) pending = null;
    }
  };

  const retryPosition = () => {
    const { bookId, position } = failedPosition.value;
    return persistReadingPosition(bookId, position, position.timestamp);
  };

  // Timestamp the movement, not a later debounce or an idle tab's close.
  const flush = () => {
    clearTimeout(timer);
    if (!changedAt) return;
    const position = bookContent.value?.position?.();
    if (!position) return;
    persistReadingPosition(currentBookKey.value, position, changedAt);
    changedAt = null;
  };
  const schedulePersistReadingPosition = () => {
    if (!currentBookKey.value) return;
    changedAt = Date.now();
    clearTimeout(timer);
    timer = setTimeout(flush, 700);
  };
  const dispose = () => {
    flush();
    changedAt = null;
  };

  // A reload can destroy the document before the async storage lock is granted.
  const onHide = () => {
    flush();
    if (pending) checkpoint(pending.bookId, pending.position);
  };
  window.addEventListener("pagehide", onHide);
  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", onHide);
    dispose();
  });

  return { persistReadingPosition, schedulePersistReadingPosition, failedPosition, retryPosition, dispose };
}
