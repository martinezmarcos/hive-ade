import { expect, it } from 'vitest'
import { formatArguments, splitArguments } from './arguments'

it('joins quoted fragments and respects shell escapes', () => {
  expect(splitArguments(`one" and "'two' "" a\\ b "c\\d" "\\$HOME"`)).toEqual([
    'one and two',
    '',
    'a b',
    'c\\d',
    '$HOME'
  ])
  expect(() => splitArguments("'unfinished")).toThrow()
  expect(() => splitArguments('trailing\\')).toThrow()
})
it('round trips empty strings, mixed quotes, Unicode and whitespace', () => {
  const args = ['', "I'm", '"quoted"', "'\\'", 'a\nb', 'a\rb', 'é\t😁', '$HOME', '`false`']
  const text = formatArguments(args)
  expect(text).not.toMatch(/[\r\n]/)
  expect(splitArguments(text)).toEqual(args)
})
