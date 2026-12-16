import { HiveError, type HiveApi, type UpdateState } from '@shared/contract'
import type { Emit } from './events'

const EVERY_MS = 4 * 60 * 60_000

/** How this copy of Hive gets and installs a new version. */
export type Installer = {
  /** The newer version, or null. */
  find(): Promise<string | null>
  /** Downloads it and checks that it is whole. */
  download(onProgress: (percent: number) => void): Promise<void>
  /** Puts it in place and starts it. Hive quits after this resolves. */
  install(): Promise<void>
}

type Deps = {
  emit: Emit
  /** Null for a copy that cannot update itself, such as one in development. */
  installer: Installer | null
  automatic: () => boolean
}

export class Updates {
  private state: UpdateState
  private timer: NodeJS.Timeout | null = null
  private checking: Promise<void> | null = null

  constructor(private readonly deps: Deps) {
    this.state = { phase: 'none', version: null, percent: null, supported: !!deps.installer }
  }

  start(): void {
    if (!this.deps.installer) return
    // Being offline is no news. The button in settings is the one that says so.
    const tick = () => void (this.deps.automatic() && this.api.check().catch(() => {}))
    this.timer = setInterval(tick, EVERY_MS)
    tick()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch }
    this.deps.emit('updates.changed', this.state)
  }

  private get installer(): Installer {
    if (!this.deps.installer) throw new HiveError('invalid', 'This copy of Hive cannot update itself.')
    return this.deps.installer
  }

  private async look(): Promise<void> {
    const version = await this.installer.find().catch((error: unknown) => {
      console.warn('[hive] could not look for updates', error)
      throw new HiveError('network', 'Could not look for updates. Check the connection.')
    })
    // A download may have started meanwhile.
    if (this.state.phase === 'none' || this.state.phase === 'available') this.set({ phase: version ? 'available' : 'none', version })
  }

  readonly api: HiveApi['updates'] = {
    get: async () => this.state,
    check: async () => {
      if (this.state.phase !== 'none' && this.state.phase !== 'available') return
      await (this.checking ??= this.look().finally(() => (this.checking = null)))
    },
    download: async () => {
      if (this.state.phase === 'ready') return
      if (this.state.phase !== 'available') throw new HiveError('invalid', 'There is nothing to download.')
      this.set({ phase: 'downloading', percent: 0 })
      try {
        await this.installer.download((percent) => {
          const whole = Math.floor(percent)
          if (whole !== this.state.percent) this.set({ percent: whole })
        })
        this.set({ phase: 'ready', percent: null })
      } catch (error) {
        console.warn('[hive] could not download the update', error)
        this.set({ phase: 'available', percent: null })
        throw new HiveError('network', 'The update could not be downloaded. Try again.')
      }
    },
    install: async () => {
      if (this.state.phase !== 'ready') throw new HiveError('invalid', 'The update is not downloaded yet.')
      this.set({ phase: 'installing' })
      try {
        await this.installer.install()
      } catch (error) {
        this.set({ phase: 'ready' })
        throw error instanceof HiveError ? error : new HiveError('internal', `The update could not be installed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
}
