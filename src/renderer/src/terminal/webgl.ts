import type { IBufferCell, Terminal } from '@xterm/xterm'
import type { WebglAddon } from '@xterm/addon-webgl'
import { dimForegroundColor } from './theme'
import type { MessageBoxes } from './messageBoxes'
import type { RGB } from '../state/color'

type Vertices = { attributes: Float32Array }
type Painter = { updateBackgrounds?: (model: unknown) => void; _updateRectangle: (v: Vertices, at: number, fg: number, bg: number, ...rest: number[]) => void }
type Color = { css: string; rgba: number }
type Atlas = {
  _config?: { minimumContrastRatio: number; colors?: { background?: Color } }
  _resolveBackgroundRgba?: (bgColorMode: number, bgColor: number, inverse: boolean) => number
  _getForegroundColor?: (bg: number, bgColorMode: number, bgColor: number, fg: number, fgColorMode: number,
    fgColor: number, inverse: boolean, dim: boolean, bold: boolean, exclude: boolean) => Color
}
type Renderer = {
  _rectangleRenderer?: { value?: Painter }
  _gl?: WebGL2RenderingContext
  _charAtlas?: Atlas
  _terminal?: Terminal
  _model?: { selection?: { isCellSelected: (terminal: Terminal, x: number, y: number) => boolean } }
  _updateModel?: (start: number, end: number) => void
  renderRows?: (start: number, end: number) => void
  _refreshCharAtlas?: () => void
  _initializeWebGLState?: () => unknown
}

const messagePainters = new WeakMap<object, { boxes: MessageBoxes; selected: (row: number, start: number, end: number) => boolean }>()
const patchedPainters = new WeakSet<object>()
const patchedAtlases = new WeakSet<object>()
const patchedRenderers = new WeakSet<object>()

/**
 * xterm paints an opaque box behind italic, dim and underlined text when the background is
 * transparent: those flags share bits with the background color, and the box has a fixed alpha of 1.
 * Cells on the default background get a clear box instead. Checked against addon-webgl 0.19.
 */
function clearDefaultBackground(renderer: Renderer) {
  const painter = renderer._rectangleRenderer?.value
  const proto = painter && (Object.getPrototypeOf(painter) as Painter)
  if (!proto?._updateRectangle || patchedPainters.has(proto)) return
  patchedPainters.add(proto)
  const original = proto._updateRectangle
  const INVERSE = 0x4000000, COLOR_MODE = 0x3000000, ALPHA = 7
  proto._updateRectangle = function (vertices, at, fg, bg, ...rest) {
    original.call(this, vertices, at, fg, bg, ...rest)
    const message = messagePainters.get(this)
    if (!(fg & INVERSE) && (!(bg & COLOR_MODE) ||
        ((bg & COLOR_MODE) === COLOR_MODE && message?.boxes.rectangles.get(rest[2]!) === (bg & 0xffffff) &&
          !message.selected(rest[2]!, rest[0]!, rest[1]!)))) {
      vertices.attributes[at + ALPHA] = 0
    }
  }
}

function fixBlend(renderer: Renderer) {
  const gl = renderer._gl
  // GlyphRenderer uses straight-alpha textures on a premultiplied canvas.
  // Keep color blending and use source alpha only once for the alpha channel.
  gl?.blendFuncSeparate?.(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
}

function fixDim(renderer: Renderer) {
  const atlas = renderer._charAtlas
  const proto = atlas && (Object.getPrototypeOf(atlas) as Atlas)
  const original = proto?._getForegroundColor
  if (!proto || !original || patchedAtlases.has(proto)) return
  patchedAtlases.add(proto)
  proto._getForegroundColor = function (bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse, dim, bold, exclude) {
    const config = this._config
    const background = config?.colors?.background
    const reference = bgColorMode === 0 ? background?.rgba : this._resolveBackgroundRgba?.(bgColorMode, bgColor, inverse)
    if (dim && !inverse && config?.minimumContrastRatio === 4.5 && reference !== undefined) {
      // Bypass both xterm's half-contrast cache and its dim opacity, preserving
      // the original RGB (including bold ANSI selection).
      const color = original.call(this, bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse, false, bold, true)
      return dimForegroundColor(color.rgba, reference)
    }
    return original.call(this, bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse, dim, bold, exclude)
  }
}

/** Private addon-webgl 0.19 hooks. Atlas prototypes are shared, but the renderer
 * and its context belong to a single addon. Reapply after context restoration. */
export function patchWebgl(gpu: WebglAddon, boxes?: MessageBoxes) {
  const renderer = (gpu as unknown as { _renderer?: Renderer })._renderer
  if (!renderer || patchedRenderers.has(renderer)) return
  patchedRenderers.add(renderer)
  clearDefaultBackground(renderer)
  fixBlend(renderer)
  fixDim(renderer)
  const rows = renderer.renderRows
  const updateModel = renderer._updateModel
  let changed = false
  if (rows && updateModel && boxes && renderer._model) {
    renderer.renderRows = function (start, end) {
      const painter = renderer._rectangleRenderer?.value
      if (painter?.updateBackgrounds && patchedPainters.has(Object.getPrototypeOf(painter))) {
        messagePainters.set(painter, { boxes, selected: (row, start, end) => {
          const terminal = renderer._terminal
          const selection = renderer._model?.selection
          if (!terminal || !selection) return boxes.selectionIntersects?.(row, start, end) ?? false
          if (!terminal.hasSelection()) return false
          const y = row + terminal.buffer.active.viewportY
          for (let x = start; x < end; x++) if (selection.isCellSelected(terminal, x, y)) return true
          return false
        } })
        const atlas = renderer._charAtlas
        const foreground = atlas?._getForegroundColor
        changed = boxes.prepare(foreground && ((cell: IBufferCell): RGB => {
          const fgMode = cell.getFgColorMode(), bgMode = cell.getBgColorMode()
          const fgColor = cell.getFgColor(), bgColor = cell.getBgColor()
          // The atlas uses the packed attributes as its contrast-cache key.
          const packed = cell as IBufferCell & { fg?: number; bg?: number }
          const fg = packed.fg ?? (fgMode | Math.max(0, fgColor) | cell.isBold())
          const bg = packed.bg ?? (bgMode | Math.max(0, bgColor) | cell.isDim())
          const { rgba } = foreground.call(atlas, bg, bgMode, bgColor, fg, fgMode, fgColor, false, !!cell.isDim(), !!cell.isBold(), false)
          return [rgba >>> 24, (rgba >>> 16) & 255, (rgba >>> 8) & 255]
        }))
      } else boxes.dispose()
      rows.call(this, start, end)
    }
    renderer._updateModel = function (start, end) {
      updateModel.call(this, start, end)
      // The xterm cell model can be identical when only the group boundary
      // changes (for example when a prompt scrolls out of the lookback).
      if (changed) {
        renderer._rectangleRenderer?.value?.updateBackgrounds?.(renderer._model)
        changed = false
      }
    }
  }
  const refresh = renderer._refreshCharAtlas
  if (refresh) renderer._refreshCharAtlas = function () {
    refresh.call(this)
    fixDim(this)
  }
  const initialize = renderer._initializeWebGLState
  if (initialize) renderer._initializeWebGLState = function () {
    const result = initialize.call(this)
    clearDefaultBackground(this)
    fixBlend(this)
    fixDim(this)
    return result
  }
}
