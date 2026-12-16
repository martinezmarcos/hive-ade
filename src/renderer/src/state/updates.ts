import { create } from 'zustand'
import type { UpdateState } from '@shared/contract'
import { hive } from '../api'
import { report } from './data'

export const useUpdate = create<UpdateState>(() => ({ phase: 'none', version: null, percent: null, supported: false }))

export function connectUpdates() {
  let seen = false
  const off = hive.on('updates.changed', (state) => {
    seen = true
    useUpdate.setState(state)
  })
  hive.updates.get().then((state) => {
    if (!seen) useUpdate.setState(state)
  }, report)
  return off
}
