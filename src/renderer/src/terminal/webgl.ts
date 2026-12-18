import type { WebglAddon } from '@xterm/addon-webgl'
import { dimForegroundColor, LIGHT_CONTRAST_BACKGROUND } from './theme'

type Vertices = { attributes: Float32Array }
type Painter = { _updateRectangle: (v: Vertices, at: number, fg: number, bg: number, ...rest: number[]) => void }
type Color = { css: string; rgba: number }
type Atlas = {
  _config?: { minimumContrastRatio: number; colors?: { background?: Color } }
  _getForegroundColor?: (bg: number, bgColorMode: number, bgColor: number, fg: number, fgColorMode: number,
    fgColor: number, inverse: boolean, dim: boolean, bold: boolean, exclude: boolean) => Color
}
type Renderer = {
  _rectangleRenderer?: { value?: Painter }
  _gl?: WebGL2RenderingContext
  _charAtlas?: Atlas
  _refreshCharAtlas?: () => void
  _initializeWebGLState?: () => unknown
}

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
    if (!(fg & INVERSE) && !(bg & COLOR_MODE)) vertices.attributes[at + ALPHA] = 0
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
  const lightBackground = Number.parseInt(LIGHT_CONTRAST_BACKGROUND.slice(1), 16)
  proto._getForegroundColor = function (bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse, dim, bold, exclude) {
    const config = this._config
    const background = config?.colors?.background
    if (dim && !inverse && bgColorMode === 0 && config?.minimumContrastRatio === 4.5 &&
        background && background.rgba >>> 8 === lightBackground) {
      // Bypass both xterm's half-contrast cache and its dim opacity, preserving
      // the original RGB (including bold ANSI selection).
      const color = original.call(this, bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse, false, bold, true)
      return dimForegroundColor(color.rgba, background.rgba)
    }
    return original.call(this, bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse, dim, bold, exclude)
  }
}

/** Private addon-webgl 0.19 hooks. Atlas prototypes are shared, but the renderer
 * and its context belong to a single addon. Reapply after context restoration. */
export function patchWebgl(gpu: WebglAddon) {
  const renderer = (gpu as unknown as { _renderer?: Renderer })._renderer
  if (!renderer || patchedRenderers.has(renderer)) return
  patchedRenderers.add(renderer)
  clearDefaultBackground(renderer)
  fixBlend(renderer)
  fixDim(renderer)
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
