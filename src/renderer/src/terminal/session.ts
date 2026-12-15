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
const lifecycle = new Map<string, Promise<void>>()
function enqueue(id: string, task: () => Promise<void>) {
  const next = (lifecycle.get(id) ?? Promise.resolve()).then(task).catch((error) => {
    if (!(error instanceof HiveError && error.code === 'not-found')) report(error)
  })
  lifecycle.set(id, next)
  void next.then(() => {
    if (lifecycle.get(id) === next) lifecycle.delete(id)
  })
}
export function mountTerminal(id: string, host: HTMLDivElement) {
  const term = new Terminal({ allowTransparency: true, screenReaderMode: false, overviewRuler: { width: 4 } })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(host)
  screens.set(id, term)
  let gpu: WebglAddon | undefined
  let mode: string | undefined
  let live = true
  let attached = false
  let fitFrame = 0
  const resize = () => {
    cancelAnimationFrame(fitFrame)
    fitFrame = requestAnimationFrame(() => {
      if (host.clientWidth && host.clientHeight) fit.fit()
    })
  }
  function configure(s: Settings, light: boolean) {
    const t = s.terminal
    host.style.backgroundColor = !light && t.theme === 'hive-light' ? '#f5f5f5' : 'transparent'
    light ||= t.theme === 'hive-light'
    const reduced = s.appearance.reduceEffects || matchMedia('(prefers-reduced-motion: reduce)').matches
    term.options = {
      fontFamily: '"' + t.fontFamily.replace(/"/g, '') + '", ui-monospace, monospace',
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
        green: light ? '#286e50' : '#91cba5',
        cyan: light ? '#23636e' : '#8dcbd0'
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
    else inputQueue = inputQueue.then(() => hive.terminals.write(id, input)).catch(report)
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
      .catch(report)
  })
  term.onSelectionChange(() => {
    if (data().settings.terminal.copyOnSelect && term.hasSelection())
      run(hive.system.writeClipboard(term.getSelection()))
  })
  term.onResize(({ cols, rows }) => {
    if (attached) run(hive.terminals.resize(id, cols, rows))
  })
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  let ack = Promise.resolve()
  const stream = orderedOutput((chunk) =>
    term.write(chunk.data, () => {
      ack = ack
        .then(() => hive.terminals.ack(id, chunk.seq))
        .catch((error) => {
          if (live || !(error instanceof HiveError && error.code === 'not-found')) report(error)
        })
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
      cancelAnimationFrame(fitFrame)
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
