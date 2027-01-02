import type { Socket } from 'node:net'
import type { Status } from './status'

/** Part of the socket name. Raise it on any incompatible change. */
export const PROTOCOL = 1

export type SpawnSpec = {
  id: string
  file: string
  /** A string is a whole command line, for Windows. */
  args: string[] | string
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  scrollback: number
  /** Typed once the shell has printed its first prompt. */
  initialInput?: string
  /** What the screen already shows before the process starts. */
  screen?: string
  /** Where to keep a `SavedScreen` while the session exists, for when this computer stops. */
  saveTo?: string
}

/** What a shell needs to come back after a restart of the computer. */
export type SavedScreen = { screen: string; /** Where the shell was. Null where that cannot be read. */ cwd: string | null }

export type SessionState = { id: string; pid: number; cols: number; rows: number; title: string; exitCode: number | null; /** Missing until the program reports one. */ status?: Status }

export type HostOps = {
  hello: { input: object; output: { build: string; sessions: SessionState[] } }
  spawn: { input: SpawnSpec; output: SessionState }
  attach: { input: { id: string }; output: { data: string; seq: number; cols: number; rows: number } }
  detach: { input: { id: string }; output: null }
  /** The screen as text to repaint, without attaching. A host from before this answers null. */
  snapshot: { input: { id: string }; output: string | null }
  write: { input: { id: string; data: string }; output: null }
  ack: { input: { id: string; seq: number }; output: null }
  resize: { input: { id: string; cols: number; rows: number }; output: null }
  clear: { input: { id: string }; output: null }
  kill: { input: { id: string }; output: null }
  /** Refused while any session exists. */
  retire: { input: object; output: null }
}
export type HostOp = keyof HostOps

export type HostRequest = { [O in HostOp]: { id: number; op: O; input: HostOps[O]['input'] } }[HostOp]
export type HostReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string }
export type HostEvent =
  | { event: 'data'; id: string; data: string; seq: number }
  /** Output happened on a session nobody is attached to. */
  | { event: 'activity'; id: string }
  | { event: 'title'; id: string; title: string }
  /** OSC 9, the notification some agents send through the terminal. */
  | { event: 'notice'; id: string; text: string }
  | { event: 'status'; id: string; status: Status }
  /** Only on Windows, which knows the process a moment after the session starts. */
  | { event: 'pid'; id: string; pid: number }
  /** `killed` by a signal, as when the computer shuts down. */
  | { event: 'exit'; id: string; exitCode: number; killed?: boolean }

/** One JSON value per line. JSON escapes newlines, so a line break is always a frame end. */
export const send = (socket: Socket, message: HostRequest | HostReply | HostEvent): void => {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
}

export function readFrames(socket: Socket, onFrame: (frame: unknown) => void): void {
  let pending = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      let frame: unknown
      try {
        frame = JSON.parse(line)
      } catch {
        socket.destroy()
        return
      }
      onFrame(frame)
    }
  })
}
