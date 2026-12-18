export function matchingFonts(fonts: readonly string[], draft: string, showAll: boolean) {
  const query = draft.trim().toLocaleLowerCase()
  return showAll || !query ? fonts : fonts.filter(font => font.toLocaleLowerCase().includes(query))
}

export function fontChoice(draft: string, highlighted: string | null, committed: string, fonts: readonly string[], reason: 'enter' | 'blur' | 'escape') {
  if (draft === committed && highlighted === null) return { draft: committed, save: null }
  let next = committed
  if (reason === 'enter') next = highlighted ?? draft
  if (reason === 'blur') {
    next = fonts.length ? fonts.find(font => font.toLocaleLowerCase() === draft.trim().toLocaleLowerCase()) ?? committed : draft
  }
  return { draft: next, save: next === committed ? null : next }
}

type Bounds = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width'>

export function fontPopupBounds(field: Bounds, pane: Bounds, zoom: number) {
  const below = Math.max(0, (pane.bottom - field.bottom) / zoom - 8)
  const above = Math.max(0, (field.top - pane.top) / zoom - 8)
  const side = below >= 320 || below >= above ? 'bottom' : 'top'
  return {
    side: side as 'bottom' | 'top',
    width: field.width / zoom,
    maxWidth: Math.max(field.width, field.right - pane.left - 4 * zoom) / zoom,
    maxHeight: Math.min(320, side === 'bottom' ? below : above)
  }
}
