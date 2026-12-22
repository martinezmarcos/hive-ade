import { expect, it, vi } from 'vitest'
import type { OpenBotState } from '@shared/contract'

vi.mock('../api', () => ({ hive: { openbot: {}, on: vi.fn() } }))
import { clearOpenBotReveal, connectOpenBotReveal, makeOpenBotWatcher, useOpenBotReveal } from './openbot'
import { hive } from '../api'
import { useView } from './view'

const state: OpenBotState = { status: 'running', agents: [], routines: [], channels: [], threads: [] }

it('shares one watch and only unwatches after the last user leaves', async () => {
  const api = { watch: vi.fn(async () => state), unwatch: vi.fn(async () => {}) }
  const off = vi.fn()
  const subscribe = vi.fn(() => off)
  const update = vi.fn()
  const retain = makeOpenBotWatcher(api, subscribe, update)
  const a = retain(), b = retain()
  expect(subscribe).toHaveBeenCalledTimes(1)
  await vi.waitFor(() => expect(api.watch).toHaveBeenCalledTimes(1))
  a()
  expect(api.unwatch).not.toHaveBeenCalled()
  expect(off).not.toHaveBeenCalled()
  b(); b()
  await vi.waitFor(() => expect(api.unwatch).toHaveBeenCalledTimes(1))
  expect(off).toHaveBeenCalledTimes(1)
})

it('serializes rapid release and reacquisition and ignores the stale snapshot', async () => {
  let finish!: (value: OpenBotState) => void
  const first = new Promise<OpenBotState>(resolve => { finish = resolve })
  const events: string[] = []
  const api = {
    watch: vi.fn().mockImplementationOnce(() => { events.push('watch'); return first }).mockImplementationOnce(async () => { events.push('watch'); return state }),
    unwatch: vi.fn(async () => { events.push('unwatch') })
  }
  const update = vi.fn()
  const retain = makeOpenBotWatcher(api, () => () => {}, update)
  const release = retain()
  await vi.waitFor(() => expect(events).toEqual(['watch']))
  release()
  const releaseAgain = retain()
  finish({ ...state, status: 'closed' })
  await vi.waitFor(() => expect(events).toEqual(['watch', 'unwatch', 'watch']))
  expect(update.mock.calls.some(([patch]) => patch.state?.status === 'closed')).toBe(false)
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith({ state, loaded: true, failure: null }))
  releaseAgain()
})


it('routes notification reveals to the right view and consumes only the matching request', () => {
  const off = vi.fn()
  vi.mocked(hive.on).mockReturnValue(off)
  const disconnect = connectOpenBotReveal()
  const [event, receive] = vi.mocked(hive.on).mock.calls.at(-1)!
  expect(event).toBe('openbot.reveal')
  const reveal = receive as (target: { agentId: string; routineId: string | null }) => void
  const agent = { agentId: 'a', routineId: null }
  reveal(agent)
  expect(useView.getState().view).toBe('flow')
  expect(useOpenBotReveal.getState().target).toBe(agent)
  const routine = { agentId: 'a', routineId: 'r' }
  reveal(routine)
  expect(useView.getState().view).toBe('automations')
  clearOpenBotReveal(agent)
  expect(useOpenBotReveal.getState().target).toBe(routine)
  clearOpenBotReveal(routine)
  expect(useOpenBotReveal.getState().target).toBeNull()
  disconnect()
  expect(off).toHaveBeenCalled()
})
