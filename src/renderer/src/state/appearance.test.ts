import { expect, it } from 'vitest'
import { textOnAccent } from './appearance'

it('chooses the higher contrast text from accent luminance', () => {
  expect(textOnAccent('#ffffff')).toBe('#000000')
  expect(textOnAccent('#000000')).toBe('#ffffff')
  expect(textOnAccent('#ffff00')).toBe('#000000')
  expect(textOnAccent('#14265a')).toBe('#ffffff')
  expect(textOnAccent('#757575')).toBe('#ffffff')
  expect(textOnAccent('#767676')).toBe('#000000')
})
