import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// The window manager swallows clicks on a dragging area, and only a real mouse shows it.
it('lets only empty parts of the title bar move the window', () => {
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8').replace(/\/\*.*?\*\//gs, '')
  const dragging = [...css.matchAll(/([^{}]+)\{[^{}]*app-region:\s*drag/g)].flatMap((m) => m[1]!.split(',').map((s) => s.trim()))
  expect(dragging).toEqual(['.titlebar > .spacer', '.title-rail > .brand'])
})
