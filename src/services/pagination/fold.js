// Local coordinates start at the outer corner of the sheet. The crease
// bisects the segment between that corner and the pointer. Reflecting the
// paper about it rotates the printed reverse by twice the normal's angle.
export function fold(width, height, pull, lift, bottom) {
  const distance = Math.min(width * 2, Math.max(0, pull));
  // The corner cannot stretch beyond a page radius from the binding.
  const rise = Math.min(height, lift, Math.sqrt(distance * (2 * width - distance)));
  const slope = distance ? rise / distance : 0;
  const near = (distance + rise * slope) / 2;
  const far = near - height * slope;
  const sign = bottom ? -1 : 1;
  return {
    top: bottom ? far : near, bottom: bottom ? near : far,
    angle: sign * Math.atan(slope), y: sign * rise,
    depth: Math.hypot(distance, rise) / 2,
  };
}
