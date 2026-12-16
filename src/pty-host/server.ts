import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { readFrames, send, type HostEvent, type HostReply, type HostRequest } from './protocol'
import { Session } from './session'

/** True only when something answers. Any error other than "nobody there" counts as occupied. */
function isServed(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = connect(path)
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', (error: NodeJS.ErrnoException) => {
      resolve(error.code !== 'ECONNREFUSED' && error.code !== 'ENOENT')
    })
  })
}

/**
 * Serves sessions to one window at a time. The process leaves on its own once it has no sessions
 * and no window. It never unlinks its socket on the way out: by then the path could belong to a
 * successor. A dead socket file is replaced by the next host instead.
 */
export async function serve(options: { path: string; build: string; idleMs: number; exit: () => void }): Promise<{ /** Writes every screen to disk now. */ save: () => void }> {
  const { path, build, idleMs, exit } = options
  // A named pipe of Windows is not a file, and goes away with its process.
  const isFile = process.platform !== 'win32'
  if (isFile) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    chmodSync(dirname(path), 0o700)
  }
  if (await isServed(path)) {
    exit()
    return { save: () => {} }
  }
  if (isFile) rmSync(path, { force: true })

  const sessions = new Map<string, Session>()
  let client: Socket | null = null
  let idle: NodeJS.Timeout | null = null
  const checkIdle = () => {
    if (idle) clearTimeout(idle)
    idle = client || sessions.size ? null : setTimeout(exit, idleMs)
  }
  const emit = (event: HostEvent) => {
    if (client) send(client, event)
  }

  async function handle(request: HostRequest): Promise<unknown> {
    if (request.op === 'hello') return { build, sessions: [...sessions.values()].map((s) => s.state) }
    if (request.op === 'retire') {
      if (sessions.size) throw new Error('The host still has sessions.')
      setTimeout(exit, 20)
      return null
    }
    if (request.op === 'spawn') {
      if (sessions.has(request.input.id)) throw new Error('That session already exists.')
      const session = new Session(request.input, emit)
      sessions.set(request.input.id, session)
      return session.state
    }
    const session = sessions.get(request.input.id)
    if (!session) throw new Error('Unknown session.')
    switch (request.op) {
      case 'attach':
        return session.attach()
      case 'detach':
        return session.detach()
      case 'snapshot':
        return session.snapshot()
      case 'write':
        return session.write(request.input.data)
      case 'ack':
        return session.ack(request.input.seq)
      case 'resize':
        return session.resize(request.input.cols, request.input.rows)
      case 'clear':
        return session.clear()
      case 'kill':
        await session.kill()
        session.forget()
        sessions.delete(request.input.id)
        // The window may have left while this one was ending.
        checkIdle()
        return null
    }
  }

  const server = createServer((socket) => {
    // A probe from another starting host connects and leaves. Only a first frame claims the seat.
    socket.on('error', () => socket.destroy())
    readFrames(socket, (frame) => {
      const request = frame as HostRequest
      if (client !== socket) {
        if (request.op !== 'hello') return socket.destroy()
        const previous = client
        client = socket
        previous?.destroy()
        for (const session of sessions.values()) session.detach()
        checkIdle()
      }
      const reply = (message: HostReply) => send(socket, message)
      handle(request).then(
        (value) => reply({ id: request.id, ok: true, value: value ?? null }),
        (error: unknown) => reply({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) })
      )
    })
    socket.on('close', () => {
      if (client !== socket) return
      client = null
      for (const session of sessions.values()) session.detach()
      checkIdle()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, resolve)
  })
  checkIdle()
  return { save: () => sessions.forEach((session) => session.save()) }
}
