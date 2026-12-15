import { useEffect, useState } from 'react'
import type { Project, SystemInfo } from '@shared/contract'
import { hive } from './api'

/** Placeholder that proves the bridge works. Build 1 replaces it with the real shell. */
export function App() {
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    void hive.system.info().then(setInfo)
    void hive.projects.list().then(setProjects)
    return hive.on('projects.changed', setProjects)
  }, [])
  return (
    <main className="h-full bg-neutral-950/80 p-8 font-sans text-neutral-200">
      <h1 className="text-xl font-semibold">Hive</h1>
      <p data-testid="info">{info ? `${info.platform} ${info.appVersion}` : 'Connecting…'}</p>
      <ul data-testid="projects">{projects.map((p) => <li key={p.id}>{p.name}</li>)}</ul>
    </main>
  )
}
