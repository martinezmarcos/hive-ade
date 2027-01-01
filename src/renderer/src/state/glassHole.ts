type Box = { left: number; top: number; width: number; height: number }

/** A `clip-path` that leaves out of `part` what is behind `dialog`. Its border stays over the part, so no gap shows around it. */
export function glassHole(dialog: Box, part: Box, radius: number, zoom: number) {
  const px = (value: number) => Math.round(value * 100) / 100
  const x = px((dialog.left - part.left) / zoom + 1), y = px((dialog.top - part.top) / zoom + 1)
  const w = px(dialog.width / zoom - 2), h = px(dialog.height / zoom - 2)
  const r = Math.max(0, Math.min(radius - 1, w / 2, h / 2))
  const arc = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`
  // The outer edge is far away, because shadows and outlines go past the part.
  return `path(evenodd, "M-9999 -9999H99999V99999H-9999ZM${px(x + r)} ${y}h${px(w - 2 * r)}${arc(r, r)}v${px(h - 2 * r)}${arc(-r, r)}h${px(2 * r - w)}${arc(-r, -r)}v${px(2 * r - h)}${arc(r, -r)}Z")`
}
