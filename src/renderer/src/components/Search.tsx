import { LoadNote } from './LoadNote'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { SearchMatch } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { openContent } from '../state/layout'
import { baseName, dirName, FileMark } from './FileMark'
import { Icon } from './Icons'
import { ScrollArea } from './ScrollArea'

const LIMIT = 1000
/** Survives closing the panel. */
const useSearch = create<{ text: string; regex: boolean; caseSensitive: boolean }>(() => ({
  text: '',
  regex: false,
  caseSensitive: false
}))
type Result = { matches: SearchMatch[]; truncated: boolean }
export function Search({ worktree }: { worktree: string }) {
  const { text, regex, caseSensitive } = useSearch()
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const focus = () => input.current?.select()
    focus()
    window.addEventListener('hive:search', focus)
    return () => window.removeEventListener('hive:search', focus)
  }, [])
  useEffect(() => {
    setError('')
    if (!text) {
      setResult(null)
      setBusy(false)
      return
    }
    let live = true
    setBusy(true)
    const timer = setTimeout(() => {
      hive.files
        .search(worktree, { text, regex, caseSensitive, limit: LIMIT })
        .then(
          (next) => live && setResult(next),
          (e) => {
            if (!live) return
            setResult(null)
            setError(e.message)
          }
        )
        .finally(() => live && setBusy(false))
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [worktree, text, regex, caseSensitive, attempt])
  const groups = Map.groupBy(result?.matches ?? [], (m) => m.path)
  return (
    <div className="panel search">
      <div className={'field ' + (busy ? 'busy' : '')}>
        <Icon name="search" size={14} />
        <input
          ref={input}
          value={text}
          placeholder="Search in files"
          aria-label="Search in files"
          spellCheck={false}
          onChange={(e) => useSearch.setState({ text: e.target.value })}
        />
        <button
          title="Match case"
          aria-pressed={caseSensitive}
          onClick={() => useSearch.setState({ caseSensitive: !caseSensitive })}
        >
          Aa
        </button>
        <button title="Regular expression" aria-pressed={regex} onClick={() => useSearch.setState({ regex: !regex })}>
          .*
        </button>
      </div>
      {error && <LoadNote failure={{ message: error, retry: () => retry(n => n + 1) }} />}
      {busy && !result && <LoadNote loading="Searching…" />}
      {!error && result && (
        <p className="panel-note" role="status">
          {result.matches.length
              ? `${result!.matches.length}${result!.truncated ? '+' : ''} results in ${groups.size} files`
              : 'No results.'}
        </p>
      )}
      <ScrollArea className="panel-scroll">
        {[...groups].map(([path, matches]) => {
          const open = !closed.has(path)
          return (
            <section key={path}>
              <button
                className="file-row"
                aria-expanded={open}
                title={path}
                onClick={() => {
                  const next = new Set(closed)
                  if (open) next.add(path)
                  else next.delete(path)
                  setClosed(next)
                }}
              >
                <span className={'chevron ' + (open ? 'open' : '')}>
                  <Icon name="chevron" size={12} />
                </span>
                <FileMark path={path} />
                <span>{baseName(path)}</span>
                <small>{dirName(path)}</small>
                <em>{matches.length}</em>
              </button>
              {open &&
                matches.map((m, i) => {
                  const at = m.column - 1 - m.previewStart
                  const lead = m.preview.slice(0, at).trimStart()
                  return (
                    <button
                      key={i}
                      className="match"
                      title={path + ':' + m.line}
                      onClick={() =>
                        run(
                          openContent(worktree, { kind: 'file', path }, { reveal: { line: m.line, column: m.column, length: m.length } })
                        )
                      }
                    >
                      <i>{m.line}</i>
                      <code>
                        {lead.length > 28 ? '…' + lead.slice(-28) : lead}
                        <mark>{m.preview.slice(at, at + m.length)}</mark>
                        {m.preview.slice(at + m.length)}
                      </code>
                    </button>
                  )
                })}
            </section>
          )
        })}
      </ScrollArea>
    </div>
  )
}
