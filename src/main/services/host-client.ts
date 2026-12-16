import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, relative } from 'node:path'
import { HiveError } from '@shared/contract'
import {
  PROTOCOL, readFrames, send,
  type HostEvent, type HostOp, type HostOps, type HostReply, type HostRequest, type SessionState
} from '../../pty-host/protocol'

/** Short on purpose: Unix socket paths are limited to about 100 characters. */
export function socketPath(dataDir: string): string {
  const profile = createHash('sha256').update(dataDir).digest('hex').slice(0, 12)
  if (process.platform === 'win32') return `\\\\.\\pipe\\hive-${profile}-v${PROTOCOL}`
  const base = process.env['XDG_RUNTIME_DIR'] ?? join(tmpdir(), `hive-${userInfo().uid}`)
  return join(base, 'hive', `${profile}-v${PROTOCOL}.sock`)
}

/** By content: inside a package every file claims to have been modified just now. */
export const buildId = (entry: string): string => createHash('sha256').update(readFileSync(entry)).digest('hex').slice(0, 12)

const open = (path: string): Promise<Socket | null> =>
  new Promise((resolve) => {
    const socket = connect(path)
    socket.once('connect', () => resolve(socket))
    socket.once('error', () => resolve(null))
  })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Chromium leaves many descriptors inheritable: sockets, the GPU, its cookie files. The host outlives
 * the app, so it would keep them all open and hand them to every agent. Bash closes everything
 * above stderr and then becomes the program. Plain sh cannot: dash only takes one-digit numbers.
 */
const CLOSE_INHERITED = 'for f in /dev/fd/*; do n=${f##*/}; if [ "$n" -gt 2 ]; then eval "exec $n>&-"; fi; done; exec "$@"'

export function detachedCommand(file: string, args: string[]): [string, string[]] {
  // Windows only passes on what it is told to.
  if (process.platform === 'win32') return [file, args]
  const bash = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash'].find((path) => existsSync(path))
  return bash ? [bash, ['--norc', '--noprofile', '-c', CLOSE_INHERITED, 'hive', file, ...args]] : [file, args]
}

/** The AppImage Hive runs from. Another one may have started Hive, and left its own variables behind. */
export function ownAppImage(env = process.env, execPath = process.execPath): string | null {
  const { APPIMAGE: file, APPDIR: folder } = env
  return file && folder && execPath.startsWith(`${folder}/`) ? file : null
}

/**
 * An AppImage is a disk that goes away when the window closes, and the host would lose its files. So
 * the host starts the AppImage again, and gets a disk that lasts as long as it does.
 */
export function hostCommand(entry: string, args: string[], appImage = ownAppImage()): [string, string[]] {
  if (!appImage) return [process.execPath, [entry, ...args]]
  const inside = JSON.stringify(relative(process.resourcesPath, entry))
  const load = `const { join, dirname } = require('path'); process.argv.splice(1, 0, 'pty-host'); import(require('url').pathToFileURL(join(dirname(process.execPath), 'resources', ${inside})).href)`
  // Its launcher puts this flag first when it is missing and the system needs it, where Node would refuse it.
  return [appImage, ['-e', load, ...args, '--no-sandbox']]
}

type Options = {
  dataDir: string
  entry: string
  onEvent: (event: HostEvent) => void
  /** The host died or dropped us. Every session is gone or unreachable. */
  onLost: () => void
}

/** Talks to the PTY host and starts one when none is running. */
export class HostClient {
  private socket: Socket | null = null
  private connecting: Promise<SessionState[]> | null = null
  private nextId = 1
  private readonly waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>()
  private readonly path: string
  private readonly build: string

  constructor(private readonly options: Options) {
    this.path = socketPath(options.dataDir)
    this.build = buildId(options.entry)
  }

  /** Connects if needed. Resolves with the sessions that were already running. */
  ensure(): Promise<SessionState[]> {
    if (this.socket) return Promise.resolve([])
    this.connecting ??= this.connect().finally(() => (this.connecting = null))
    return this.connecting
  }

  call<O extends HostOp>(op: O, input: HostOps[O]['input']): Promise<HostOps[O]['output']> {
    // Sent at once when it can be, so that what is asked right before `disconnect` still arrives.
    return this.socket && !this.connecting ? this.request(op, input) : this.ensure().then(() => this.request(op, input))
  }

  private request<O extends HostOp>(op: O, input: HostOps[O]['input']): Promise<HostOps[O]['output']> {
    const { socket } = this
    if (!socket) return Promise.reject(new HiveError('internal', 'The terminal service is not running.'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      send(socket, { id, op, input } as HostRequest)
    })
  }

  private async connect(): Promise<SessionState[]> {
    for (let attempt = 0; attempt < 4; attempt++) {
      let socket = await open(this.path)
      if (!socket) {
        this.start()
        for (let tries = 0; tries < 100 && !socket; tries++) {
          await wait(50)
          socket = await open(this.path)
        }
      }
      if (!socket) break
      this.adopt(socket)
      const hello = await this.request('hello', {}).catch(() => null)
      if (!hello) {
        // It was on its way out, as when the computer restarts. The next one takes over.
        if (this.socket === socket) this.socket = null
        socket.destroy()
        await wait(100)
        continue
      }
      // An idle host from an older build is replaced. One with live sessions speaks the same protocol, so keep it.
      if (hello.build === this.build || hello.sessions.length) return hello.sessions
      await this.request('retire', {})
      this.socket = null
      socket.destroy()
      await wait(100)
    }
    throw new HiveError('internal', 'The terminal service did not start. Details are in pty-host.log.')
  }

  private adopt(socket: Socket): void {
    this.socket = socket
    socket.on('error', () => socket.destroy())
    readFrames(socket, (frame) => {
      if ('event' in (frame as object)) return this.options.onEvent(frame as HostEvent)
      const reply = frame as HostReply
      const pending = this.waiting.get(reply.id)
      this.waiting.delete(reply.id)
      if (reply.ok) pending?.resolve(reply.value as never)
      else pending?.reject(new Error(reply.error))
    })
    socket.on('close', () => {
      if (this.socket !== socket) return
      this.socket = null
      for (const { reject } of this.waiting.values()) reject(new HiveError('internal', 'The terminal service stopped.'))
      this.waiting.clear()
      this.options.onLost()
    })
  }

  private start(): void {
    mkdirSync(this.options.dataDir, { recursive: true })
    const log = openSync(join(this.options.dataDir, 'pty-host.log'), 'a', 0o600)
    const child = spawn(...detachedCommand(...hostCommand(this.options.entry, [this.path, this.build])), {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', log, log],
      cwd: process.platform === 'win32' ? homedir() : '/',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
    child.on('error', (error) => console.error('[hive] could not start the PTY host', error))
    child.unref()
    closeSync(log)
  }

  /** Leaves the host and its sessions running. */
  disconnect(): void {
    const { socket } = this
    this.socket = null
    socket?.end()
  }
}
