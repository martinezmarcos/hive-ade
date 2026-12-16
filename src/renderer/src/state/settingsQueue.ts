import { applySettingsPatch, DEFAULT_SETTINGS, type HiveApi, type Settings, type SettingsPatch } from '@shared/contract'

type Write = { patch: SettingsPatch; reset?: keyof Settings; slider?: string }

export function settingsQueue(
  api: HiveApi['settings'],
  publish: (value: Settings) => void,
  report: (e: unknown) => void
) {
  let confirmed = DEFAULT_SETTINGS
  const pending: Write[] = []
  let running: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const preview = () => publish(pending.reduce((value, job) => applySettingsPatch(value, job.patch), confirmed))
  function receive(value: Settings) {
    confirmed = value
    preview()
  }
  function flush(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    if (running) return running.then(flush)
    if (!pending.length) return Promise.resolve()
    const job = pending[0]!
    running = (async () => {
      try {
        confirmed = await (job.reset ? api.reset(job.reset) : api.update(job.patch))
      } catch (error) {
        report(error)
      } finally {
        pending.shift()
        running = undefined
        preview()
      }
    })()
    return running.then(() => (timer ? undefined : flush()))
  }
  function enqueue(job: Write) {
    const last = pending.at(-1)
    if (job.slider && last?.slider === job.slider && !(running && pending.length === 1)) pending.pop()
    pending.push(job)
    preview()
    if (!job.slider) return flush()
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), 180)
    return Promise.resolve()
  }
  return {
    receive,
    flush,
    update: (patch: SettingsPatch, slider?: string) => enqueue({ patch, slider }),
    reset: (section: keyof Settings) => enqueue({ reset: section, patch: { [section]: DEFAULT_SETTINGS[section] } })
  }
}
