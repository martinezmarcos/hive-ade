import { execFile } from 'node:child_process'
import { mkdirSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { SerializeAddon } from '@xterm/addon-serialize'
import headless from '@xterm/headless'
import { spawn, type IPty } from 'node-pty'
import type { HostEvent, SavedScreen, SessionState, SpawnSpec } from './protocol'
import { STATUS_REPLY, StatusBoard } from './status'

/** Output is merged for this long, so a busy agent costs a few messages per frame and not hundreds. */
const BATCH_MS = 5
/** Stop reading the process above this many unparsed characters, and go on below the lower mark. */
const HIGH_WATER = 1_000_000
const LOW_WATER = 200_000
const ASK_KIND = '\x1b[c'
/** What xterm says it is. */
const KIND_REPLY = '\x1b[?1;2c'
const CUT_MS = 50
const KILL_GRACE_MS = 2_000
const ACTIVITY_EVERY_MS = 500

const windows = process.platform === 'win32'
/** The console that comes with node-pty, so Windows 10 gets the same one as Windows 11. */
const CONSOLE = { backend: 'conpty', buildNumber: 26100 } as const

/** Snapshots are kept on disk, one for each terminal. */
const SNAPSHOT_LINES = 1000
/** The most that a power cut can take. */
const SAVE_EVERY_MS = 3_000

/** A process plus a headless copy of its screen, which is what lets a window reattach later. */
export class Session {
  readonly state: SessionState
  private readonly pty: IPty
  private readonly screen: headless.Terminal
  private readonly serializer = new SerializeAddon()
  private attached = false
  private seq = 0
  private batch = ''
  /** The end of the output, when it could be the start of a question. */
  private cut = ''
  private cutTimer: NodeJS.Timeout | null = null
  private batchTimer: NodeJS.Timeout | null = null
  /** For each chunk the headless screen has not parsed yet, whether the window got it too. */
  private readonly parsing: boolean[] = []
  /** Characters the headless screen has not parsed yet. */
  private unparsed = 0
  /** Chunks sent to the window and not confirmed yet. */
  private unconfirmed: { seq: number; size: number }[] = []
  private paused = false
  private lastActivity = 0
  private readonly board = new StatusBoard()
  private saveTimer: NodeJS.Timeout | null = null
  private cwd: string | null = null

  constructor(
    private readonly spec: SpawnSpec,
    private readonly emit: (event: HostEvent) => void
  ) {
    this.screen = new headless.Terminal({
      cols: spec.cols, rows: spec.rows, scrollback: spec.scrollback, allowProposedApi: true, ...(windows ? { windowsPty: CONSOLE } : {})
    })
    this.screen.loadAddon(this.serializer as never)
    if (spec.screen) this.screen.write(`${spec.screen}\x1b[0m\r\n`)
    this.pty = spawn(spec.file, spec.args, {
      name: 'xterm-256color', cols: spec.cols, rows: spec.rows, cwd: spec.cwd, env: spec.env,
      // Without the cursor of the old text, the console would start by clearing it.
      ...(windows ? { useConptyDll: true, conptyInheritCursor: !!spec.screen } : {})
    })
    this.state = { id: spec.id, pid: this.pty.pid, cols: spec.cols, rows: spec.rows, title: '', exitCode: null }

    this.screen.onTitleChange((title) => {
      this.state.title = title
      this.emit({ event: 'title', id: spec.id, title })
    })
    this.screen.parser.registerOscHandler(9, (text) => {
      // `4;` is a progress bar, which shares the number.
      if (text.startsWith('9;')) this.cwd = text.slice(2).replace(/^"(.*)"$/, '$1')
      else if (!text.startsWith('4;')) this.emit({ event: 'notice', id: spec.id, text: text.slice(0, 500) })
      return true
    })
    this.screen.parser.registerOscHandler(7501, (text) => {
      // Always answered here: the window does not know this sequence.
      if (text.startsWith('?')) this.write(STATUS_REPLY)
      else if (this.board.apply(text)) {
        this.state.status = this.board.status
        this.emit({ event: 'status', id: spec.id, status: this.state.status })
      }
      return true
    })
    // Programs ask the terminal questions (cursor position, colors). The window answers those it
    // gets. What was here before it attached reaches it as a snapshot, which has no questions in it.
    this.screen.onData((reply) => {
      if (!this.parsing[0]) this.write(reply)
    })

    let initialInput = spec.initialInput
    this.pty.onData((output) => {
      // Windows knows the process only once the console is connected.
      if (this.state.pid !== this.pty.pid) {
        this.state.pid = this.pty.pid
        this.emit({ event: 'pid', id: spec.id, pid: this.state.pid })
      }
      if (initialInput !== undefined) {
        const text = initialInput
        initialInput = undefined
        setTimeout(() => this.write(`${text}\r`), 150)
      }
      if (windows) this.answerConsole(output)
      else this.add(output)
    })
    this.pty.onExit(({ exitCode, signal }) => {
      this.add(this.cut)
      this.cut = ''
      this.flush()
      this.state.exitCode = signal ? 128 + signal : exitCode
      this.save()
      this.emit({ event: 'exit', id: spec.id, exitCode: this.state.exitCode, ...(signal ? { killed: true } : {}) })
    })
  }

  private add(data: string): void {
    this.batch += data
    this.batchTimer ??= setTimeout(() => this.flush(), BATCH_MS)
  }

  /**
   * The Windows console asks where the cursor is when it starts below old text and again after a
   * resize, and draws from there. Two screens could answer it, this one and the window's, which may be
   * behind or still loading. So the question never leaves this process. What programs ask, the console
   * answers by itself.
   *
   * It also asks what kind of terminal this is before it starts the program, and waits up to three
   * seconds for that. It takes the answer as the end of the others, so they go in the order it asked.
   */
  private answerConsole(output: string): void {
    // With the questions in it, at the odd places.
    const parts = (this.cut + output).split(/(\x1b\[(?:6n|c))/)
    const last = parts.pop()!
    for (let i = 0; i < parts.length; i += 2) {
      this.add(parts[i]!)
      this.flush()
      this.screen.write('', () => {
        if (parts[i + 1] === ASK_KIND) return this.write(KIND_REPLY)
        const { cursorX, cursorY } = this.screen.buffer.active
        this.write(`\x1b[${cursorY + 1};${Math.min(cursorX, this.state.cols - 1) + 1}R`)
      })
    }
    // The question may arrive in two pieces.
    this.cut = /\x1b(?:\[6?)?$/.exec(last)?.[0] ?? ''
    if (last.length > this.cut.length) this.add(last.slice(0, last.length - this.cut.length))
    if (this.cutTimer) clearTimeout(this.cutTimer)
    this.cutTimer = this.cut ? setTimeout(() => { this.add(this.cut); this.cut = '' }, CUT_MS) : null
  }

  private flush(): void {
    if (this.batchTimer) clearTimeout(this.batchTimer)
    this.batchTimer = null
    const data = this.batch
    if (!data) return
    this.batch = ''
    this.seq += 1
    this.unparsed += data.length
    this.parsing.push(this.attached)
    this.screen.write(data, () => {
      this.parsing.shift()
      this.unparsed -= data.length
      this.applyPressure()
    })
    if (this.attached) {
      this.unconfirmed.push({ seq: this.seq, size: data.length })
      this.emit({ event: 'data', id: this.state.id, data, seq: this.seq })
    }
    this.saveSoon()
    const now = Date.now()
    if (!this.attached && now - this.lastActivity > ACTIVITY_EVERY_MS) {
      this.lastActivity = now
      this.emit({ event: 'activity', id: this.state.id })
    }
    this.applyPressure()
  }

  private applyPressure(): void {
    if (this.state.exitCode !== null) return
    const waiting = Math.max(this.unparsed, this.unconfirmed.reduce((sum, chunk) => sum + chunk.size, 0))
    if (!this.paused && waiting > HIGH_WATER) {
      this.paused = true
      this.pty.pause()
    } else if (this.paused && waiting < LOW_WATER) {
      this.paused = false
      this.pty.resume()
    }
  }

  /** The snapshot covers every chunk up to `seq`. Later chunks go out as events, maybe before this resolves. */
  attach(): Promise<{ data: string; seq: number; cols: number; rows: number }> {
    this.flush()
    this.unconfirmed = []
    this.attached = true
    const seq = this.seq
    // xterm parses in order, so when this empty write is done the screen holds exactly `seq`.
    return new Promise((resolve) =>
      this.screen.write('', () =>
        resolve({ data: this.serializer.serialize(), seq, cols: this.state.cols, rows: this.state.rows })
      )
    )
  }

  /** Only the normal screen: what a full-screen program drew means nothing once it is gone. */
  snapshot(): Promise<string> {
    this.flush()
    return new Promise((resolve) => this.screen.write('', () => {
      // With it goes the folder.
      this.save()
      resolve(this.text())
    }))
  }

  private text = (): string => this.serializer.serialize({ scrollback: SNAPSHOT_LINES, excludeAltBuffer: true, excludeModes: true })

  private saveSoon(): void {
    if (this.spec.saveTo) this.saveTimer ??= setTimeout(() => this.save(), SAVE_EVERY_MS)
  }

  /** At once, because the computer may be shutting down. */
  save(): void {
    const { saveTo } = this.spec
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (!saveTo) return
    try {
      if (process.platform === 'linux' && this.state.exitCode === null) this.cwd = readlinkSync(`/proc/${this.pty.pid}/cwd`)
    } catch {
      // It just ended. The last folder still counts.
    }
    try {
      mkdirSync(dirname(saveTo), { recursive: true, mode: 0o700 })
      writeFileSync(`${saveTo}.tmp`, JSON.stringify({ screen: this.text(), cwd: this.cwd } satisfies SavedScreen), { mode: 0o600 })
      renameSync(`${saveTo}.tmp`, saveTo)
    } catch (error) {
      console.error(new Date().toISOString(), 'could not save a screen', error)
    }
  }

  /** For a terminal that was closed on purpose. */
  forget(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (this.spec.saveTo) rmSync(this.spec.saveTo, { force: true })
  }

  detach(): void {
    this.attached = false
    this.unconfirmed = []
    this.applyPressure()
  }

  ack(seq: number): void {
    this.unconfirmed = this.unconfirmed.filter((chunk) => chunk.seq > seq)
    this.applyPressure()
  }

  write(data: string): void {
    if (this.state.exitCode === null) this.pty.write(data)
  }

  resize(cols: number, rows: number): void {
    if (cols === this.state.cols && rows === this.state.rows) return
    this.flush()
    Object.assign(this.state, { cols, rows })
    this.screen.resize(cols, rows)
    if (this.state.exitCode !== null) return
    try {
      this.pty.resize(cols, rows)
    } catch {
      // Windows tells about the end of a process a moment after it.
    }
  }

  clear(): void {
    this.flush()
    this.screen.write('', () => {
      this.screen.clear()
      this.saveSoon()
    })
  }

  /** Resolves when the process is gone. */
  async kill(): Promise<void> {
    if (this.state.exitCode !== null) return
    const gone = new Promise<void>((resolve) => this.pty.onExit(() => resolve()))
    if (windows) return this.killTree(gone)
    this.signal('SIGHUP')
    const force = setTimeout(() => this.signal('SIGKILL'), KILL_GRACE_MS)
    await gone
    clearTimeout(force)
  }

  /** Windows has no signals nor process groups. The tree has to go from the top, while it can still be followed. */
  private async killTree(gone: Promise<void>): Promise<void> {
    const started = Date.now()
    while (!this.pty.pid && this.state.exitCode === null && Date.now() - started < KILL_GRACE_MS) await new Promise((resolve) => setTimeout(resolve, 20))
    if (this.pty.pid) await new Promise<void>((resolve) => execFile('taskkill', ['/PID', String(this.pty.pid), '/T', '/F'], { windowsHide: true }, () => resolve()))
    const late = new Promise<void>((resolve) => setTimeout(resolve, KILL_GRACE_MS))
    await Promise.race([gone, late])
    try {
      this.pty.kill()
    } catch {
      // Already gone.
    }
  }

  private signal(name: 'SIGHUP' | 'SIGKILL'): void {
    // The PTY child leads its own process group, so this reaches what it started too.
    try {
      process.kill(-this.pty.pid, name)
    } catch {
      try {
        process.kill(this.pty.pid, name)
      } catch {
        // Already gone.
      }
    }
  }
}
