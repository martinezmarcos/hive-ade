import { expect, it } from 'vitest'
import { glassHole } from './glassHole'

const dialog = { left: 100, top: 80, width: 200, height: 120 }

it('cuts the dialog out of a part, in the coordinates of the part and under the border', () => {
  const path = glassHole(dialog, { left: 10, top: 30, width: 900, height: 600 }, 14, 1)
  // 100 - 10 + 1 of border + 13 of corner, and 80 - 30 + 1.
  expect(path).toContain('M104 51h172')
  expect(path).toContain('evenodd')
})

it('counts in the pixels of a zoomed interface', () => {
  const at = (n: number) => ({ left: dialog.left * n, top: dialog.top * n, width: dialog.width * n, height: dialog.height * n })
  const part = { left: 10, top: 30, width: 900, height: 600 }
  const zoomed = { left: 12.5, top: 37.5, width: 1125, height: 750 }
  expect(glassHole(at(1.25), zoomed, 14, 1.25)).toBe(glassHole(dialog, part, 14, 1))
})

it('never turns a corner larger than the dialog', () => {
  expect(glassHole({ left: 0, top: 0, width: 12, height: 12 }, { left: 0, top: 0, width: 50, height: 50 }, 14, 1)).toContain('a5 5 ')
})
