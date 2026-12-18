import { expect, it, vi } from 'vitest'
import { patchWebgl } from './webgl'
import type { IBufferCell } from '@xterm/xterm'
import type { RGB } from '../state/color'
import { dimForegroundColor } from './theme'

class Atlas {
  _config
  calls = 0
  constructor(light = true) {
    this._config = { minimumContrastRatio: light ? 4.5 : 1, colors: { background: { css: light ? '#b0b0b000' : '#00000000', rgba: light ? 0xb0b0b000 : 0 } } }
  }
  _getForegroundColor(_bg: number, _bgColorMode: number, _bgColor: number, _fg: number, _fgColorMode: number,
    _fgColor: number, _inverse: boolean, dim: boolean, _bold: boolean, _exclude: boolean) {
    this.calls++
    return dim ? { css: '#ffffff7f', rgba: 0xffffff7f } : { css: '#ffffff', rgba: 0xffffffff }
  }
}

class Painter {
  _updateRectangle(vertices: { attributes: Float32Array }, at: number, _fg: number, _bg: number, ..._rest: number[]) {
    vertices.attributes[at + 7] = 1
  }
}

const glyph = (atlas: Atlas, bgMode = 0, inverse = false, dim = true) =>
  atlas._getForegroundColor(0, bgMode, 0, 0, 0, 0, inverse, dim, false, false)

function fakeRenderer() {
  const gl = { SRC_ALPHA: 770, ONE_MINUS_SRC_ALPHA: 771, ONE: 1, blendFuncSeparate: vi.fn() }
  const renderer = {
    _gl: gl,
    _charAtlas: new Atlas(),
    _rectangleRenderer: { value: new Painter() },
    _refreshCharAtlas() { this._charAtlas = new Atlas() },
    _initializeWebGLState() {
      this._rectangleRenderer.value = new Painter()
      this._refreshCharAtlas()
      return 'restored'
    }
  }
  return renderer
}

it('uses separate alpha blending on load and after renderer restoration', () => {
  const renderer = fakeRenderer()
  const addon = { _renderer: renderer } as unknown as Parameters<typeof patchWebgl>[0]
  patchWebgl(addon)
  patchWebgl(addon)
  expect(renderer._gl.blendFuncSeparate).toHaveBeenCalledTimes(1)
  expect(renderer._gl.blendFuncSeparate).toHaveBeenLastCalledWith(770, 771, 1, 771)
  expect(renderer._initializeWebGLState()).toBe('restored')
  expect(renderer._gl.blendFuncSeparate).toHaveBeenCalledTimes(2)
  expect(renderer._gl.blendFuncSeparate).toHaveBeenLastCalledWith(770, 771, 1, 771)
  const vertices = { attributes: new Float32Array(8) }
  renderer._rectangleRenderer.value._updateRectangle(vertices, 0, 0, 0)
  expect(vertices.attributes[7]).toBe(0)
  renderer._rectangleRenderer.value._updateRectangle(vertices, 0, 0x4000000, 0)
  expect(vertices.attributes[7]).toBe(1)
  renderer._rectangleRenderer.value._updateRectangle(vertices, 0, 0, 0x3000000)
  expect(vertices.attributes[7]).toBe(1)
})

it('patches shared atlas prototypes once and uses each atlas configuration', () => {
  const renderer = fakeRenderer()
  const addon = { _renderer: renderer } as unknown as Parameters<typeof patchWebgl>[0]
  patchWebgl(addon)
  const expected = dimForegroundColor(0xffffffff, 0xb0b0b000)
  expect(glyph(renderer._charAtlas)).toEqual(expected)
  expect(renderer._charAtlas.calls).toBe(1)
  expect(glyph(new Atlas(false))).toEqual({ css: '#ffffff7f', rgba: 0xffffff7f })
  expect(glyph(new Atlas(), 0x3000000)).toEqual({ css: '#ffffff7f', rgba: 0xffffff7f })
  expect(glyph(new Atlas(), 0, true)).toEqual({ css: '#ffffff7f', rgba: 0xffffff7f })
  expect(glyph(new Atlas(), 0, false, false)).toEqual({ css: '#ffffff', rgba: 0xffffffff })
  renderer._refreshCharAtlas()
  expect(glyph(renderer._charAtlas)).toEqual(expected)
  expect(renderer._charAtlas.calls).toBe(1)
})

it('tolerates missing private fields', () => {
  expect(() => patchWebgl({} as Parameters<typeof patchWebgl>[0])).not.toThrow()
  expect(() => patchWebgl({ _renderer: {} } as unknown as Parameters<typeof patchWebgl>[0])).not.toThrow()
})

it('patches an atlas acquired after the addon has loaded', () => {
  const renderer = {
    _charAtlas: undefined as Atlas | undefined,
    _refreshCharAtlas() { this._charAtlas = new Atlas() }
  }
  patchWebgl({ _renderer: renderer } as unknown as Parameters<typeof patchWebgl>[0])
  renderer._refreshCharAtlas()
  expect(glyph(renderer._charAtlas!)).toEqual(dimForegroundColor(0xffffffff, 0xb0b0b000))
})

it('clears only matching explicit message rectangles and refreshes their background model when boundaries change', () => {
  const painter = Object.assign(new Painter(), { updateBackgrounds: vi.fn() })
  const renderer = {
    _rectangleRenderer: { value: painter },
    _model: {},
    _updateModel(_start: number, _end: number) {},
    renderRows(start: number, end: number) { this._updateModel(start, end) }
  }
  const boxes = { rectangles: new Map([[1, 0x323232]]), prepare: vi.fn(() => true), dispose: vi.fn(), selectionIntersects: vi.fn((_row: number, _start: number, _end: number) => false) }
  patchWebgl({ _renderer: renderer } as unknown as Parameters<typeof patchWebgl>[0], boxes as unknown as Parameters<typeof patchWebgl>[1])
  renderer.renderRows(0, 2)
  expect(painter.updateBackgrounds).toHaveBeenCalledWith(renderer._model)
  const vertices = { attributes: new Float32Array(8) }
  painter._updateRectangle(vertices, 0, 0, 0x3323232, 0, 80, 1)
  expect(vertices.attributes[7]).toBe(0)
  painter._updateRectangle(vertices, 0, 0, 0x3323232, 0, 80, 2)
  expect(vertices.attributes[7]).toBe(1)
  painter._updateRectangle(vertices, 0, 0, 0x3333333, 0, 80, 1)
  expect(vertices.attributes[7]).toBe(1)
  painter._updateRectangle(vertices, 0, 0x4000000, 0x3323232, 0, 80, 1)
  expect(vertices.attributes[7]).toBe(1)
  boxes.selectionIntersects.mockImplementation((row, start, end) => row === 1 && start < 12 && end > 4)
  renderer.renderRows(0, 2)
  painter._updateRectangle(vertices, 0, 0, 0x3323232, 4, 12, 1)
  expect(vertices.attributes[7]).toBe(1)
  painter._updateRectangle(vertices, 0, 0, 0x3323232, 12, 80, 1)
  expect(vertices.attributes[7]).toBe(0)
  boxes.rectangles.clear()
  renderer.renderRows(0, 2)
  painter._updateRectangle(vertices, 0, 0, 0x3323232, 0, 80, 1)
  expect(vertices.attributes[7]).toBe(1)
})

it('measures the foreground color xterm actually resolves for message cells', () => {
  const foreground = vi.fn(() => ({ css: '#a8b0b8', rgba: 0xa8b0b8ff }))
  const painter = Object.assign(new Painter(), { updateBackgrounds: vi.fn() })
  const renderer = {
    _charAtlas: { _getForegroundColor: foreground },
    _rectangleRenderer: { value: painter }, _model: {},
    _updateModel(_start: number, _end: number) {},
    renderRows(start: number, end: number) { this._updateModel(start, end) }
  }
  const cell = {
    getFgColorMode: () => 0x3000000, getBgColorMode: () => 0x3000000,
    getFgColor: () => 0xffffff, getBgColor: () => 0x323232,
    isDim: () => 0, isBold: () => 0,
    fg: 0x3ffffff, bg: 0x3323232
  } as unknown as IBufferCell
  const boxes = {
    rectangles: new Map<number, number>(), dispose: vi.fn(),
    prepare: (resolve?: (cell: IBufferCell) => RGB) => {
      expect(resolve?.(cell)).toEqual([168, 176, 184])
      return false
    }
  }
  patchWebgl({ _renderer: renderer } as unknown as Parameters<typeof patchWebgl>[0], boxes as unknown as Parameters<typeof patchWebgl>[1])
  renderer.renderRows(0, 1)
  expect(foreground).toHaveBeenCalledWith(0x3323232, 0x3000000, 0x323232, 0x3ffffff, 0x3000000, 0xffffff, false, false, false, false)
})
