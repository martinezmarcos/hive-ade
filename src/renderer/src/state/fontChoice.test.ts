import { expect, it } from 'vitest'
import { fontChoice, fontPopupBounds, matchingFonts } from './fontChoice'

const fonts = ['Inter', 'JetBrains Mono', 'SF Pro Text', 'DejaVu Sans Mono']

it('filters case-insensitively while typing and shows the whole list on opening the chevron', () => {
  expect(matchingFonts(fonts, ' mono ', false)).toEqual(['JetBrains Mono', 'DejaVu Sans Mono'])
  expect(matchingFonts(fonts, 'unlisted', false)).toEqual([])
  expect(matchingFonts(fonts, 'Inter', true)).toEqual(fonts)
  expect(matchingFonts(fonts, '', false)).toEqual(fonts)
  expect(matchingFonts([], 'Custom', false)).toEqual([])
})

it('saves a chosen font or a free typed font on Enter, including names missing from the list', () => {
  expect(fontChoice('mono', 'JetBrains Mono', 'Inter', fonts, 'enter')).toEqual({ draft: 'JetBrains Mono', save: 'JetBrains Mono' })
  expect(fontChoice('Unlisted Font', null, 'Inter', fonts, 'enter')).toEqual({ draft: 'Unlisted Font', save: 'Unlisted Font' })
  expect(fontChoice('mono', null, 'Inter', fonts, 'enter')).toEqual({ draft: 'mono', save: 'mono' })
  expect(fontChoice('', null, 'Inter', fonts, 'enter')).toEqual({ draft: '', save: '' })
  expect(fontChoice('Inter', null, 'Inter', fonts, 'enter')).toEqual({ draft: 'Inter', save: null })
  expect(fontChoice('other', 'Inter', 'Inter', fonts, 'enter')).toEqual({ draft: 'Inter', save: null })
})

it('restores the committed font on Escape and does not save on a subsequent blur', () => {
  for (const list of [fonts, []]) {
    const escaped = fontChoice('JetBra', 'JetBrains Mono', 'Inter', list, 'escape')
    expect(escaped).toEqual({ draft: 'Inter', save: null })
    expect(fontChoice(escaped.draft, null, 'Inter', list, 'blur')).toEqual(escaped)
  }
})

it('commits only exact installed font names on blur, with free typing when the list is empty', () => {
  expect(fontChoice('JetBra', null, 'Inter', fonts, 'blur')).toEqual({ draft: 'Inter', save: null })
  expect(fontChoice('Unlisted Font', null, 'Inter', fonts, 'blur')).toEqual({ draft: 'Inter', save: null })
  expect(fontChoice('jetbrains mono', null, 'Inter', fonts, 'blur')).toEqual({ draft: 'JetBrains Mono', save: 'JetBrains Mono' })
  expect(fontChoice('Custom Font', null, 'Custom Font', fonts, 'blur')).toEqual({ draft: 'Custom Font', save: null })
  expect(fontChoice('Custom Font', null, 'Inter', [], 'blur')).toEqual({ draft: 'Custom Font', save: 'Custom Font' })
})

it('limits the end-aligned popup to the settings pane at different zoom levels and chooses the roomier side', () => {
  const pane = { left: 250, right: 900, top: 50, bottom: 800, width: 650 }
  const field = { left: 650, right: 840, top: 200, bottom: 230, width: 190 }
  expect(fontPopupBounds(field, pane, 1)).toEqual({ side: 'bottom', width: 190, maxWidth: 586, maxHeight: 320 })
  const nearBottom = { ...field, top: 700, bottom: 730 }
  expect(fontPopupBounds(nearBottom, pane, 1).side).toBe('top')
  expect(fontPopupBounds(field, pane, 1.25).width).toBe(152)
})
