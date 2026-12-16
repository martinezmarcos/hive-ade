export type LoadFailure = { message: string; retry: () => void }

/** A changed event supersedes any initial read or retry already in flight. */
export function watchSnapshot<T>(
  subscribe: (receive: (value: T) => void) => () => void,
  read: () => Promise<T>,
  receive: (value: T) => void,
  fail: (failure: LoadFailure) => void
) {
  let generation = 0
  const refresh = () => {
    const request = ++generation
    void read().then(
      value => { if (request === generation) receive(value) },
      error => {
        if (request === generation) fail({ message: error instanceof Error ? error.message : String(error), retry: refresh })
      }
    )
  }
  const off = subscribe(value => {
    generation++
    receive(value)
  })
  refresh()
  return () => {
    generation++
    off()
  }
}
