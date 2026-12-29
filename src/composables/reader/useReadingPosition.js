import { getPosition, savePosition } from "../../services/library/bookData.js";

export function useReadingPosition({
  currentBookKey,
  chapters,
  bookContent,
}) {
  let persistTimer = null;
  const persistReadingPosition = (bookId = currentBookKey.value, snapshot) => {
    if (!bookId) return;
    const position = snapshot ?? bookContent.value?.position?.();
    if (!position) return;
    return savePosition(bookId, {
      ...position,
      timestamp: Date.now(),
    }).catch(error => console.error("Failed to save reading position", error));
  };

  const schedulePersistReadingPosition = () => {
    if (!currentBookKey.value) return;
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(persistReadingPosition, 700);
  };

  const restoreReadingPosition = async (metadata) => {
    if (!currentBookKey.value || !chapters.value.length) return;
    const bookId = currentBookKey.value;
    const saved = await getPosition(bookId, metadata);
    if (currentBookKey.value !== bookId) return;
    return saved;
  };

  const dispose = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    persistReadingPosition();
  };
  return {
    persistReadingPosition,
    schedulePersistReadingPosition,
    restoreReadingPosition,
    dispose,
  };
}
