import { useEffect, useRef, useState } from 'react'
import { findMatch, openFind } from '../terminal/find'
import { screens } from '../terminal/session'
import { Tool } from './Icons'

export function FindBar({ id, anchor }: { id: string; anchor: string }) {
  const bar = useRef<HTMLFormElement>(null),
    input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(''),
    [missing, setMissing] = useState(false)
  function search(value: string, step: 1 | -1, restart = false) {
    const term = screens.get(id)
    if (!term) return
    setMissing(!!value && !findMatch(term, value, step, restart))
    if (!value) term.clearSelection()
  }
  useEffect(() => {
    let frame = 0
    openFind.set(id, () => {
      frame = requestAnimationFrame(() => {
        bar.current?.showPopover()
        input.current?.focus()
        input.current?.select()
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      openFind.delete(id)
    }
  }, [id])
  return (
    <form
      ref={bar}
      popover="auto"
      role="search"
      aria-label="Find in terminal"
      className="find-bar"
      style={{ positionAnchor: anchor }}
      onToggle={(e) => {
        if (
          e.newState === 'closed' &&
          (document.activeElement === document.body || bar.current?.contains(document.activeElement))
        )
          screens.get(id)?.focus()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        search(query, 1)
      }}
    >
      <input
        ref={input}
        aria-label="Find text"
        placeholder="Find in terminal"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          search(e.target.value, 1, true)
        }}
      />
      <Tool icon="back" title="Previous match" disabled={!query} onClick={() => search(query, -1)} />
      <Tool icon="forward" title="Next match" disabled={!query} onClick={() => search(query, 1)} />
      <Tool
        icon="close"
        title="Close find"
        onClick={() => {
          bar.current?.hidePopover()
          screens.get(id)?.focus()
        }}
      />
      {missing && <small role="status">No results</small>}
    </form>
  )
}
