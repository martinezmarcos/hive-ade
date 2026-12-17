import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { HiveError, type Settings } from '@shared/contract'
import { hive } from '../api'
import { data, report, run } from '../state/data'
import { orderedOutput } from './stream'

export const screens = new Map<string, Terminal>()
export const pasteClipboard = new WeakMap<Terminal, () => void>()
/** xterm's own colors are made for a dark background and fade away on a light one. */
/** Cyan reads as plain text here: prompts paint folder and branch with it, and a turquoise line shouts. */
const LIGHT_ANSI = {
  red: '#b3382c', brightRed: '#c2402f', green: '#286e50', brightGreen: '#237a45', yellow: '#80610c', brightYellow: '#8c6500',
  blue: '#2459a8', brightBlue: '#2b66c4', magenta: '#83419a', brightMagenta: '#9548b0', cyan: '#4a5159', brightCyan: '#24282d',
  white: '#5c6268', brightWhite: '#2c3035', brightBlack: '#6d737a'
}
/** A shell can exit with keys, sizes or confirmations still on their way. That is not a problem to show. */
const reportUnlessGone = (error: unknown) => {
  if (!(error instanceof HiveError && error.code === 'not-found')) report(error)
}
const lifecycle = new Map<string, Promise<void>>()
function enqueue(id: string, task: () => Promise<void>) {
  const next = (lifecycle.get(id) ?? Promise.resolve()).then(task).catch(reportUnlessGone)
  lifecycle.set(id, next)
  void next.then(() => {
    if (lifecycle.get(id) === next) lifecycle.delete(id)
  })
}
/**
 * xterm paints an opaque box behind italic, dim and underlined text when the background is
 * transparent: those flags share bits with the background color, and the box has a fixed alpha of 1.
 * Cells on the default background get a clear box instead. Checked against addon-webgl 0.19.
 */
const patched = new WeakSet<object>()
function clearDefaultBackground(gpu: WebglAddon) {
  type Vertices = { attributes: Float32Array }
  type Painter = { _updateRectangle: (v: Vertices, at: number, fg: number, bg: number, ...rest: number[]) => void }
  const renderer = (gpu as unknown as { _renderer?: { _rectangleRenderer?: { value?: Painter } } })._renderer
  const painter = renderer?._rectangleRenderer?.value
  const proto = painter && (Object.getPrototypeOf(painter) as Painter)
  if (!proto?._updateRectangle || patched.has(proto)) return
  patched.add(proto)
  const original = proto._updateRectangle
  const INVERSE = 0x4000000,
    COLOR_MODE = 0x3000000,
    ALPHA = 7
  proto._updateRectangle = function (vertices, at, fg, bg, ...rest) {
    original.call(this, vertices, at, fg, bg, ...rest)
    if (!(fg & INVERSE) && !(bg & COLOR_MODE)) vertices.attributes[at + ALPHA] = 0
  }
}

/**
 * Measures the layout as it will be once the side panels stop sliding. Agents redraw their whole
 * screen on every new size, so a slide has to be one resize and not one per frame.
 */
function settled<T>(measure: () => T): T {
  const slides = document.getAnimations().filter((a) => {
    const target = a.effect instanceof KeyframeEffect ? a.effect.target : null
    return a instanceof CSSTransition && a.transitionProperty === 'width' && target?.matches('.slide, .side-divider')
  })
  const times = slides.map((a) => a.currentTime)
  // Just short of the end: a transition that gets there is over and cannot go back.
  for (const a of slides) a.currentTime = Number(a.effect!.getComputedTiming().endTime) - 0.01
  try {
    return measure()
  } finally {
    slides.forEach((a, i) => (a.currentTime = times[i]!))
  }
}

export function mountTerminal(id: string, host: HTMLDivElement) {
  const term = new Terminal({ allowTransparency: true, screenReaderMode: false, overviewRuler: { width: 4 },
    // The same console the PTY host uses there.
    ...(data().system?.platform === 'win32' ? { windowsPty: { backend: 'conpty', buildNumber: 26100 } as const } : {}) })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(host)
  screens.set(id, term)
  let gpu: WebglAddon | undefined
  let mode: string | undefined
  let live = true
  let attached = false
  let fitTimer: ReturnType<typeof setTimeout> | undefined
  const resize = () => {
    if (fitTimer !== undefined) return
    // A resize wipes the canvas and xterm paints on the next frame. From inside a frame, that shows a blank one.
    fitTimer = setTimeout(() => {
      fitTimer = undefined
      const size = settled(() => (host.clientWidth && host.clientHeight ? fit.proposeDimensions() : undefined))
      if (size && (size.cols !== term.cols || size.rows !== term.rows)) term.resize(size.cols, size.rows)
    })
  }
  function configure(s: Settings, light: boolean) {
    const t = s.terminal
    host.style.backgroundColor = !light && t.theme === 'hive-light' ? '#f5f5f5' : 'transparent'
    light ||= t.theme === 'hive-light'
    const reduced = s.appearance.reduceEffects || matchMedia('(prefers-reduced-motion: reduce)').matches
    term.options = {
      fontFamily: '"' + t.fontFamily.replace(/"/g, '') + '", ui-monospace, "Cascadia Mono", Consolas, monospace',
      fontSize: t.fontSize,
      lineHeight: t.lineHeight,
      scrollback: t.scrollback,
      cursorStyle: t.cursorStyle,
      cursorBlink: t.cursorBlink && !reduced,
      theme: {
        background: '#00000000',
        overviewRulerBorder: '#00000000',
        foreground: light ? '#24282d' : '#e7e9ec',
        cursor: light ? '#414953' : '#b8bec5',
        selectionBackground: light ? '#8baec99c' : '#7597be78',
        ...(light ? LIGHT_ANSI : { green: '#91cba5', cyan: '#c3c8cf', brightCyan: '#e7e9ec' })
      }
    }
    if (mode !== t.gpu) {
      gpu?.dispose()
      gpu = undefined
      mode = t.gpu
      if (mode !== 'off') {
        try {
          gpu = new WebglAddon()
          term.loadAddon(gpu)
          clearDefaultBackground(gpu)
          gpu.onContextLoss(() => {
            gpu?.dispose()
            gpu = undefined
          })
        } catch {
          gpu?.dispose()
          gpu = undefined
        }
      }
    }
    resize()
  }
  // A slow clipboard read must finish before the next keystroke reaches the PTY.
  let inputQueue = Promise.resolve()
  let pasteChunks: string[] | null = null
  term.onData((input) => {
    if (pasteChunks) pasteChunks.push(input)
    else inputQueue = inputQueue.then(() => hive.terminals.write(id, input)).catch(reportUnlessGone)
  })
  pasteClipboard.set(term, () => {
    inputQueue = inputQueue
      .then(async () => {
        const clipboard = await hive.system.readClipboard()
        if (!live) return
        pasteChunks = []
        try {
          term.paste(clipboard)
          const input = pasteChunks.join('')
          pasteChunks = null
          if (input) await hive.terminals.write(id, input)
        } finally {
          pasteChunks = null
        }
      })
      .catch(reportUnlessGone)
  })
  term.onSelectionChange(() => {
    if (data().settings.terminal.copyOnSelect && term.hasSelection())
      run(hive.system.writeClipboard(term.getSelection()))
  })
  term.onResize(({ cols, rows }) => {
    if (attached) void hive.terminals.resize(id, cols, rows).catch(reportUnlessGone)
  })
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  let ack = Promise.resolve()
  const stream = orderedOutput((chunk) =>
    term.write(chunk.data, () => {
      ack = ack
        .then(() => hive.terminals.ack(id, chunk.seq))
        .catch(reportUnlessGone)
    })
  )
  const off = hive.on('terminal.data', (event) => {
    if (event.terminalId === id) stream.event(event)
  })
  enqueue(id, async () => {
    if (!live) return
    const snap = await hive.terminals.attach(id)
    if (live) {
      term.resize(snap.info.cols, snap.info.rows)
      stream.snapshot(snap)
      resize()
    }
    attached = true
  })
  return {
    configure,
    dispose() {
      live = false
      off()
      observer.disconnect()
      clearTimeout(fitTimer)
      screens.delete(id)
      term.element?.remove()
      enqueue(id, async () => {
        try {
          if (attached) {
            await new Promise<void>((parsed) => term.write('', parsed))
            await ack
            await hive.terminals.detach(id)
          }
        } finally {
          term.dispose()
        }
      })
    }
  }
}
