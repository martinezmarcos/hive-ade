import { useState } from 'react'
import type { Worktree } from '@shared/contract'
import { action } from '../state/actions'
import { run, useData } from '../state/data'
import { addProject } from '../state/projects'
import { Wordmark } from './Wordmark'
import { Icon } from './Icons'
import { fileItem, includes, keyNote, openPalette, sessionItems, useFiles } from './Palette'
import { Picker, type Item } from './Picker'

const KEYS = [
  ['palette.open', 'Search everything'],
  ['file.quickOpen', 'Go to file'],
  ['sidebar.right', 'Files and Git'],
  ['tab.reopen', 'Reopen closed tab']
] as const

/** What a worktree shows when nothing is open in it. */
export function Home({ w }: { w?: Worktree }) {
  useData((s) => s.agents)
  const project = useData((s) => s.projects.find((p) => p.id === w?.projectId))
  const [query, setQuery] = useState('')
  const files = useFiles(query ? w?.id : undefined, query, 8)
  const items: Item[] = w ? sessionItems(w.id).filter((i) => includes(i.label, query)) : []
  if (w && project?.isGitRepo && includes('Create worktree', query))
    items.push({
      id: 'worktree',
      label: 'New worktree',
      group: 'Open',
      icon: <Icon name="branch" size={15} />,
      note: keyNote('worktree.create'),
      run: () => void action('worktree.create')
    })
  if (w && query) items.push(...files.map((path) => fileItem(w.id, path)))
  return (
    <div className="home">
      <div className="home-inner">
        <h1>
          <Wordmark height={44} />
        </h1>
        {w ? (
          <>
            <p className="home-place" title={w.path}>
              {project && project.name !== w.name && <>{project.name} / </>}
              <strong>{w.name}</strong>
              {w.branch && (
                <button title="Switch branch" onClick={() => openPalette('branches')}>
                  <Icon name="branch" size={12} />
                  {w.branch}
                </button>
              )}
            </p>
            <Picker
              autoFocus
              items={items}
              query={query}
              onQuery={setQuery}
              placeholder="Open an agent, a terminal or a file"
              empty="No matches."
            />
            <dl className="home-keys">
              {KEYS.map(([id, label]) => (
                <div key={id}>
                  <dt>{label}</dt>
                  <dd>
                    <kbd>{keyNote(id) ?? '—'}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <>
            <p className="home-place">Add a folder to start working in it.</p>
            <button className="primary" onClick={() => run(addProject())}>
              <Icon name="folder" />
              Add project folder
            </button>
          </>
        )}
      </div>
    </div>
  )
}
