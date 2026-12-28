// A spread can straddle the spine. Resolve from either edge so a backwards
// turn uses the actual tail of the preceding chapter, even after reflow.
export function pageWindow(target, stride, length, measure) {
  const leaves = [];
  const step = target.back ? -1 : 1;
  let index = target.index;
  let page = target.page;
  while (leaves.length < stride && index >= 0 && index < length) {
    const chapter = measure(index);
    if (!chapter) return { missing: index };
    const count = chapter.count;
    if (page == null) page = step < 0 ? count - 1 : 0;
    page = Math.min(count - 1, page);
    while (page >= 0 && page < count && leaves.length < stride) {
      leaves.push({ index, page, count });
      page += step;
    }
    index += step;
    page = null;
  }
  if (target.back) leaves.reverse();
  return { leaves };
}

export function turnTarget(leaves, direction, length) {
  const back = direction < 0;
  const edge = back ? leaves[0] : leaves.at(-1);
  if (!edge) return;
  let { index, page, count } = edge;
  page += direction;
  if (page < 0 || page >= count) {
    index += direction;
    page = null;
  }
  if (index >= 0 && index < length) return { index, page, back };
}
