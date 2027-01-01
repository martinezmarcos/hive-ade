import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type BrowserPick, type Tab } from '@shared/contract'
import { pickMessage } from '@shared/browser'
import { hive } from '../api'
import { hint } from '../state/actions'
import { addresses, focusPage, keepKeyboard, NEW_PAGE, openAddress, pageBack, pageForward, patchPage, point, pressedControl, reloadPage, sendPick, showPage, stopPage, useBrowser, type PageNote } from '../state/browser'
import { barUrl, BLANK, bottomCorners, pickedFrom, pickedName, pointTarget, shownAddress, terminalInSight } from '../state/browserRules'
import { run } from '../state/data'
import { lastTerminal, useLayouts } from '../state/layout'
import { showSession } from '../state/projects'
import { leaves } from '../state/tree'
import { AgentTargets, TargetProblem, useAgentTargets } from './AgentTargets'
import { holeOf } from './BrowserPages'
import { Icon, Tool } from './Icons'
import { ScrollArea } from './ScrollArea'

const usePage = (pageId: string) => useBrowser((s) => s.pages[pageId]) ?? NEW_PAGE

/** What the heading of its pane has for a page. */
export function BrowserBar({ pageId, url }: { pageId: string; url: string }) {
  const page = usePage(pageId)
  const input = useRef<HTMLInputElement>(null)
  const clicked = useRef(false)
  const entered = useRef(false)
  /** What is being typed. Null while it only shows where the page is. */
  const [draft, setDraft] = useState<string | null>(null)
  const [wrong, setWrong] = useState(false)
  useLayoutEffect(() => {
    addresses.set(pageId, input.current!)
    return () => void addresses.delete(pageId)
  }, [pageId])
  const editing = draft !== null
  useLayoutEffect(() => {
    // Typing can also begin with the keyboard already here, and then a selection would eat the first letter.
    if (editing && entered.current && !clicked.current) input.current!.select()
    entered.current = false
  }, [editing])
  const at = barUrl(page, url)
  const full = at === BLANK ? '' : at
  const usable = url !== BLANK && page.ready && !page.failure && !page.crashed && !page.hung && !page.sending
  return (
    <div className="browser-bar">
      <span className="browser-tools">
        <Tool icon="back" title={hint('browser.back')} disabled={!page.back} onClick={() => pageBack(pageId)} />
        <Tool icon="forward" className="browser-extra" title={hint('browser.forward')} disabled={!page.forward} onClick={() => pageForward(pageId)} />
        {page.loading
          ? <Tool icon="close" title="Stop loading" onClick={() => stopPage(pageId)} />
          : <Tool icon="refresh" title={hint('browser.reload')} disabled={url === BLANK} onClick={() => reloadPage(pageId)} />}
      </span>
      <form className="browser-address" onSubmit={(e) => {
        e.preventDefault()
        const ok = openAddress(pageId, draft ?? full)
        setWrong(!ok)
        if (ok) setDraft(null)
      }}>
        {/* In the place of the address, which is of no use meanwhile. */}
        {page.picking && <span className="browser-hint" role="status">Click an element.<span className="browser-extra"> Escape cancels.</span></span>}
        <input
          ref={input}
          hidden={page.picking}
          aria-label="Address"
          aria-invalid={wrong}
          placeholder="Address"
          spellCheck={false}
          autoComplete="off"
          value={draft ?? shownAddress(at)}
          title={full || undefined}
          onPointerDown={(e) => { keepKeyboard(pageId); clicked.current = document.activeElement !== e.currentTarget }}
          onPointerUp={(e) => {
            // The click that brought the keyboard here selects it all, unless it selected a part.
            if (clicked.current && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) e.currentTarget.select()
            clicked.current = false
          }}
          onFocus={() => { entered.current = true; setDraft(full) }}
          onChange={(e) => {
            keepKeyboard(pageId)
            setDraft(e.target.value)
            setWrong(false)
          }}
          onBlur={() => {
            setDraft(null)
            setWrong(false)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
            e.preventDefault()
            flushSync(() => {
              setDraft(full)
              setWrong(false)
            })
            e.currentTarget.select()
          }}
        />
        {wrong && <span className="browser-note browser-wrong" role="alert">That is not a web address. Try localhost:3000.</span>}
      </form>
      <span className="browser-tools">
        <Tool icon="point" className="browser-point" title={hint('browser.point')} aria-pressed={page.picking} disabled={!usable && !page.picking} onClick={() => run(point(pageId))}><span>Point</span></Tool>
        <Tool icon="link" className="browser-extra" title="Open in your browser" disabled={url === BLANK} onClick={() => run(hive.system.openExternal(at))} />
      </span>
    </div>
  )
}

/** What the user says about an element, before an agent gets it. */
function PointCard({ worktree, tab, pageId, url, pick: { element, thumbnail }, comment }: { worktree: string; tab: Tab; pageId: string; url: string; pick: BrowserPick; comment: string }) {
  const text = useRef<HTMLTextAreaElement>(null)
  const choices = useAgentTargets(worktree)
  const [selected, setSelected] = useState(() => pointTarget(choices, lastTerminal(worktree), leaves(tab.root).flatMap((p) => (p.content.kind === 'terminal' ? [p.content.terminalId] : []))))
  const [open, setOpen] = useState(false)
  const card = useRef<HTMLFormElement>(null)
  const { sending: busy, error } = usePage(pageId)
  useEffect(() => text.current?.focus(), [element.id])
  const target = choices.find((c) => c.id === selected)
  const ready = !!comment.trim() && !!target && !target.disabled && !busy
  const { title, detail } = pickedName(element)
  const from = pickedFrom(element.url, url)
  const close = () => {
    patchPage(pageId, { pick: null, comment: '', error: '' })
    focusPage(pageId)
  }
  function send() {
    if (!ready) return
    // Meanwhile the user may have gone to type somewhere else.
    const free = () => {
      const focus = document.activeElement
      return !!card.current?.isConnected && (!focus || focus === document.body || card.current.contains(focus))
    }
    void sendPick(worktree, pageId, target!.target, target!.label.replace(/^New /, ''), free)
  }
  return (
    <form
      ref={card}
      className="point-card"
      tabIndex={-1}
      aria-label="Comment on the element"
      aria-busy={busy}
      onSubmit={(e) => { e.preventDefault(); send() }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          // What was written only goes with Cancel.
          if (comment.trim()) card.current!.focus()
          else if (!busy) close()
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send() }
      }}
    >
      <ScrollArea>
        <div className="point-element">
          {thumbnail && <img src={thumbnail} alt="" />}
          <div><strong title={title}>{title}</strong><small title={detail}>{detail}</small>{from && <small title={element.url}>From {from}</small>}</div>
        </div>
        <textarea ref={text} aria-label="Comment" placeholder="What should change?" rows={3} value={comment} readOnly={busy} onChange={(e) => patchPage(pageId, { comment: e.target.value })} />
        <div className="point-targets" role="radiogroup" aria-label="Agent">
          <AgentTargets choices={choices} selected={selected} onSelect={setSelected} busy={busy} />
        </div>
        <button type="button" className="point-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className={'chevron' + (open ? ' open' : '')}><Icon name="chevron" size={12} /></span><span>What the agent gets</span>
        </button>
        {open && <pre tabIndex={0}>{pickMessage(comment.trim() ? comment : 'Your comment', element)}</pre>}
        {error && <p className="point-error" role="alert">{error}</p>}
      </ScrollArea>
      <footer>
        <TargetProblem choices={choices} selected={selected} />
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={!ready} title="Ctrl+Enter">{busy ? 'Sending…' : 'Send'}</button>
      </footer>
    </form>
  )
}

const NOTE_MS = 6_000
function Note({ worktree, pageId, note }: { worktree: string; pageId: string; note: PageNote }) {
  const close = () => patchPage(pageId, { note: null })
  useEffect(() => {
    if (note.stays) return
    const timer = setTimeout(close, NOTE_MS)
    return () => clearTimeout(timer)
  }, [note])
  const seen = useLayouts((s) => !!note.terminalId && terminalInSight(s.byId[worktree], s.expanded, note.terminalId))
  return (
    <div className="browser-note" role="status">
      <span>{note.text}</span>
      {note.terminalId && !seen && <button onClick={() => { close(); run(showSession(worktree, note.terminalId!)) }}>Show</button>}
      <Tool icon="close" title="Dismiss" onClick={close} />
    </div>
  )
}

/** The hole that the page lies over, and what goes above it. The page itself is in `BrowserPages`. */
export function BrowserPane({ worktree, pageId, url, tab, pane, focused }: { worktree: string; pageId: string; url: string; tab: Tab; pane: string; focused: boolean }) {
  const page = usePage(pageId)
  const hole = useRef<HTMLDivElement>(null)
  const expanded = useLayouts((s) => s.expanded === tab.id)
  const { left, right } = (!expanded && bottomCorners(tab.root, pane)) || { left: true, right: true }
  useLayoutEffect(() => showPage(pageId, { left, right }), [pageId, left, right])
  useEffect(() => {
    if (!focused || document.querySelector('dialog[open]')) return
    // A click in the bar or the card already says where the keyboard goes, and the page would take it away later.
    const pane = hole.current!.closest('.pane')!
    if (!pane.contains(document.activeElement) && !pressedControl(pane)) focusPage(pageId)
  }, [focused, pageId])
  return (
    <div ref={hole} className="browser-hole" style={{ anchorName: holeOf(pageId) }}>
      {url === BLANK ? (
        <div className="empty">
          <Icon name="globe" size={26} />
          <p>Type an address, such as localhost:3000</p>
        </div>
      ) : page.failure ? (
        <div className="empty" role="alert">
          <h2>{page.failure.title}</h2>
          <p>{page.failure.text}</p>
          <button disabled={page.loading} onClick={() => reloadPage(pageId)}>Retry</button>
        </div>
      ) : page.crashed ? (
        <div className="empty" role="alert">
          <h2>This page stopped working</h2>
          <p>The rest of Hive is fine.</p>
          <button onClick={() => reloadPage(pageId)}>Reload</button>
        </div>
      ) : null}
      <div className="browser-over">
        {page.hung && <div className="browser-note" role="status">
          <span>This page is not responding.</span>
          <button onClick={() => reloadPage(pageId)}>Reload</button>
        </div>}
        {page.note && <Note worktree={worktree} pageId={pageId} note={page.note} />}
        {page.pick && !page.picking && <PointCard worktree={worktree} tab={tab} pageId={pageId} url={url} pick={page.pick} comment={page.comment} />}
      </div>
    </div>
  )
}
