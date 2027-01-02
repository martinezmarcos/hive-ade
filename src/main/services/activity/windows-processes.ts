import type { AgentId } from '@shared/contract'
import { BINARIES, type AgentProcess } from './processes'

const SNAP_PROCESSES = 2
const QUERY_AND_READ = 0x410
/** Sizes and places in the 64-bit structures, which are the same on x64 and ARM. */
const ENTRY = { size: 568, pid: 8, parent: 32, name: 44 }
const PEB = { at: 8, parameters: 0x20 }
const PARAMETERS = { size: 0x3f8, commandLine: 0x70, environment: 0x80, environmentSize: 0x3f0 }
const MAX_TEXT = 1024 * 1024

type Running = { pid: number; parent: number; name: string }
type Api = { list: () => Running[]; read: (pid: number) => { commandLine: string; env: string } | null }

let loading: Promise<Api | null> | null = null

async function load(): Promise<Api | null> {
  try {
    const { default: koffi } = await import('koffi')
    const kernel = koffi.load('kernel32.dll')
    const snapshot = kernel.func('intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t flags, uint32_t pid)')
    const first = kernel.func('int __stdcall Process32FirstW(intptr_t snapshot, _Inout_ uint8_t *entry)')
    const next = kernel.func('int __stdcall Process32NextW(intptr_t snapshot, _Inout_ uint8_t *entry)')
    const open = kernel.func('intptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)')
    const close = kernel.func('int __stdcall CloseHandle(intptr_t handle)')
    const readMemory = kernel.func('int __stdcall ReadProcessMemory(intptr_t process, uintptr_t address, _Out_ uint8_t *buffer, size_t size, uintptr_t *read)')
    const query = koffi.load('ntdll.dll').func('int32_t __stdcall NtQueryInformationProcess(intptr_t process, int32_t kind, _Out_ uint8_t *buffer, uint32_t size, uint32_t *length)')

    const copy = (handle: number | bigint, address: bigint, size: number): Buffer => {
      const buffer = Buffer.alloc(size)
      if (!address || !readMemory(handle, address, buffer, size, null)) throw new Error('The process cannot be read.')
      return buffer
    }
    return {
      list: () => {
        const handle = snapshot(SNAP_PROCESSES, 0) as number | bigint
        if (Number(handle) === -1) return []
        try {
          const entry = Buffer.alloc(ENTRY.size)
          entry.writeUInt32LE(ENTRY.size, 0)
          const found: Running[] = []
          for (let more = first(handle, entry); more; more = next(handle, entry)) {
            const name = entry.toString('utf16le', ENTRY.name, ENTRY.size - 4)
            found.push({ pid: entry.readUInt32LE(ENTRY.pid), parent: entry.readUInt32LE(ENTRY.parent), name: name.slice(0, name.indexOf('\0')) })
          }
          return found
        } finally {
          close(handle)
        }
      },
      read: (pid) => {
        const handle = open(QUERY_AND_READ, 0, pid) as number | bigint
        if (!Number(handle)) return null
        try {
          const basic = Buffer.alloc(48)
          if (query(handle, 0, basic, basic.length, null) !== 0) return null
          const parameters = copy(handle, copy(handle, basic.readBigUInt64LE(PEB.at) + BigInt(PEB.parameters), 8).readBigUInt64LE(0), PARAMETERS.size)
          const line = copy(handle, parameters.readBigUInt64LE(PARAMETERS.commandLine + 8), parameters.readUInt16LE(PARAMETERS.commandLine))
          const size = Number(parameters.readBigUInt64LE(PARAMETERS.environmentSize))
          const env = copy(handle, parameters.readBigUInt64LE(PARAMETERS.environment), Math.min(size, MAX_TEXT))
          return { commandLine: line.toString('utf16le'), env: env.toString('utf16le') }
        } catch {
          // It ended meanwhile.
          return null
        } finally {
          close(handle)
        }
      },
    }
  } catch (error) {
    console.error('[hive] agents typed into a shell will not be found', error)
    return null
  }
}

/** As programs themselves split it: backslashes only count before a quote. */
export function splitCommandLine(line: string): string[] {
  const args: string[] = []
  let current = ''
  let open = false
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!
    if (char === '\\') {
      let count = 1
      while (line[i + count] === '\\') count++
      i += count - 1
      const beforeQuote = line[i + 1] === '"'
      current += '\\'.repeat(beforeQuote ? count >> 1 : count)
      if (beforeQuote && count % 2) {
        current += '"'
        i++
      }
      open = true
    } else if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"'
        i++
      } else quoted = !quoted
      open = true
    } else if (!quoted && /\s/.test(char)) {
      if (open) args.push(current)
      current = ''
      open = false
    } else {
      current += char
      open = true
    }
  }
  if (open) args.push(current)
  return args
}

/** The same as `agentUnder`, for Windows, where there is no /proc. */
export async function windowsAgentUnder(shell: number, depth: number): Promise<AgentProcess | null> {
  const api = await (loading ??= load())
  if (!api) return null
  const running = api.list()
  let level = running.filter(({ pid }) => pid === shell)
  for (let left = depth; level.length; left--) {
    for (const { pid, name } of level) {
      const agent = agentOf(name)
      const process = agent && api.read(pid)
      if (process) return { agent, pid, env: folders(process.env), files: [], args: splitCommandLine(process.commandLine).slice(1) }
    }
    if (!left) return null
    const parents = new Set(level.map(({ pid }) => pid))
    level = running.filter(({ pid, parent }) => parents.has(parent) && !parents.has(pid))
  }
  return null
}

function agentOf(file: string): AgentId | null {
  const name = file.toLowerCase().replace(/\.exe$/, '')
  return Object.hasOwn(BINARIES, name) ? BINARIES[name]! : null
}

/** Only where each keeps its files, as on Linux. */
function folders(env: string): Record<string, string> {
  return Object.fromEntries(env.split('\0').flatMap((pair) => {
    const [, key, value] = /^(CLAUDE_CONFIG_DIR|CODEX_HOME)=(.*)$/is.exec(pair) ?? []
    return key ? [[key.toUpperCase(), value!]] : []
  }))
}
