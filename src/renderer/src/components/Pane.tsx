import { HarnessStatus } from './HarnessStatus'
import { WorkerMark } from './BotFace'
import { StateMark, WorkLight } from './StateMark'
import { HarnessMenu } from './HarnessMenu'
import { lazy, Suspense, useEffect, useRef, useId } from 'react'
import type { ActionId, PaneNode, Tab } from '@shared/contract'
import { action, hint } from '../state/actions'
import { accountChoices } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { clearDraft, openBrowser, useBrowser } from '../state/browser'
import { pageLabel } from '../state/browserRules'
import { run, useData } from '../state/data'
import { hive } from '../api'
import { useReviewDelivery } from '../state/review'
import { selected } from '../state/projects'
import { useWallpaper } from '../state/wallpaper'
import { activate, addTerminal, editTab } from '../state/layout'
import { transform, type Leaf } from '../state/tree'
import { terminalIdentity } from '../state/terminalIdentity'
import { mountTerminal, screens } from '../terminal/session'
import { AgentMark } from './AgentMark'
import { BrowserBar, BrowserPane } from './Browser'
import { baseName } from './FileMark'
import { FindBar } from './FindBar'
import { Tool } from './Icons'
import { Menu } from './Menu'
import { Divider } from './Divider'

const FilePane = lazy(() => import('./Files').then(m => ({ default: m.FilePane })))
const ReviewPane = lazy(() => import('./Review').then(m => ({ default: m.ReviewPane })))
const DiffPane = lazy(() => import('./Files').then(m => ({ default: m.DiffPane })))

export function Command({ id, label }: { id: ActionId; label: string }) {
  return (
    <button title={hint(id)} onClick={() => action(id)}>
      {label}
    </button>
  )
}
export function PaneCommands({ terminal = true }: { terminal?: boolean }) {
  return (
    <>
      <Command id="terminal.splitRight" label="Split right" />
      <Command id="terminal.splitDown" label="Split down" />
      <BrowserSplit />
      <Command id="terminal.equalizePanes" label="Equalize panes" />
      <AgentSplits />
      <HarnessSplits />
      {terminal && (
        <>
          <hr />
          <Command id="terminal.copy" label="Copy selection" />
          <Command id="terminal.paste" label="Paste" />
          <Command id="terminal.dictate" label="Dictate" />
          <Command id="terminal.search" label="Find in terminal" />
          <Command id="terminal.selectAll" label="Select all" />
          <Command id="terminal.clear" label="Clear scrollback" />
        </>
      )}
      <hr />
      <Command id="terminal.closePane" label="Close pane" />
    </>
  )
}
function BrowserSplit() {
  const worktree = useData(s => selected(s)?.id)
  return worktree && <button onClick={() => run(openBrowser(worktree, { split: true }))}>Split with browser</button>
}
function HarnessSplits() {
  const worktree = useData(s => selected(s)?.id)
  return <HarnessMenu worktree={worktree} direction="row" />
}
/** Puts an agent of a chosen account beside this one, so several can work in one tab. Only with accounts to choose from. */
function AgentSplits() {
  const { agents, settings } = useData()
  const accounts = useAccounts(s => s.accounts)
  const worktree = useData(s => selected(s)?.id)
  const rows = agents.filter(a => a.binaryPath && settings.agents[a.id].enabled)
    .flatMap(a => accountChoices(accounts, a.id).map(account => ({ a, account })))
  if (!worktree || !rows.length) return null
  return <>
    <hr />
    {rows.map(({ a, account }) => (
      <button key={account.id} title={'Split right with ' + a.name + ' · ' + account.label}
        onClick={() => run(addTerminal(worktree, a.id, { direction: 'row', accountId: account.id }))}>
        <AgentMark agent={a.id} />
        Split with {a.name}
        <small>{account.label}</small>
      </button>
    ))}
  </>
}
function Screen({ id, focused, light }: { id: string; focused: boolean; light: boolean }) {
  const frame = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const session = useRef<ReturnType<typeof mountTerminal> | null>(null)
  const settings = useData((s) => s.settings)
  const wallpaper = useWallpaper()
  useEffect(() => {
    const mounted = mountTerminal(id, host.current!, frame.current!)
    session.current = mounted
    return () => {
      mounted.dispose()
      session.current = null
    }
  }, [id])
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const configure = () => session.current?.configure(settings, light)
    configure()
    motion.addEventListener('change', configure)
    return () => motion.removeEventListener('change', configure)
  }, [settings, light, id, wallpaper])
  useEffect(() => {
    if (focused && !document.querySelector('dialog[open]')) screens.get(id)?.focus()
  }, [focused, id])
  return <div ref={frame} className="terminal-frame">
    <div ref={host} className="terminal-host" aria-label="Terminal input and output" />
  </div>
}
type Props = { worktree: string; tab: Tab; light: boolean }
function Pane({ node, worktree, tab, light }: { node: Leaf } & Props) {
  const agents = useData(s => s.agents)
  const focusFollowsMouse = useData(s => s.settings.terminal.focusFollowsMouse)
  const anchor = '--pane-' + useId().replace(/[^a-z0-9-]/gi, '')
  const content = node.content
  const term = useData(s => content.kind === 'terminal' ? s.terminals.find(t => t.id === content.terminalId) : undefined)
  const pageTitle = useBrowser(s => content.kind === 'browser' ? s.pages[content.pageId]?.title : undefined)
  const loading = useBrowser(s => content.kind === 'browser' && !!s.pages[content.pageId]?.loading)
  const draft = useBrowser(s => content.kind === 'terminal' && !!s.drafts[content.terminalId])
  const delivery = useReviewDelivery(s => s.byWorktree[worktree])
  const focused = tab.activePaneId === node.id
  const focus = () => {
    if (!focused) activate(worktree, tab.id, node.id)
  }
  const identity = terminalIdentity(term, agents)
  const login = term?.agent?.accountId ?? term?.shellAccountId
  // Only when it tells panes apart.
  const account = useAccounts(s => (identity.agent && accountChoices(s.accounts, identity.agent).find(a => a.id === login)?.label) || null)
  if (content.kind === 'terminal' && !term) return <div className="empty">This pane is unavailable.</div>
  const title = identity.title ?? (content.kind === 'terminal' ? '' : content.kind === 'review' ? 'Review' : content.kind === 'browser' ? pageLabel(content.url, pageTitle) : content.path)
  const name = term ? identity.name : content.kind === 'browser' ? title : baseName(title)
  const state = term?.exitCode != null ? 'exited' : (term?.agent?.state ?? 'shell')
  return (
    <section
      className={'pane ' + (focused ? 'focused' : '')}
      aria-label={title}
      style={{ anchorName: anchor }}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      onMouseEnter={() => {
        if (focusFollowsMouse) focus()
      }}
    >
      {(tab.root.type === 'split' || term?.harness || content.kind === 'browser') && (
        <div className={'pane-heading' + (term?.checks ? ' has-checks' : '')}>
          {(state === 'working' || loading) && <WorkLight />}
          {term && <WorkerMark botId={term.harness?.id} agent={identity.agent} moving={state === 'working'} />}
          {content.kind === 'browser' ? <BrowserBar pageId={content.pageId} url={content.url} /> : <strong title={term?.harness ? name + ' · ' + (agents.find(a => a.id === identity.agent)?.name ?? '') : name}>{name}</strong>}
          {term?.checks && <HarnessStatus checks={term.checks} />}
          {account && <small title={account}>{account}</small>}
          {content.kind !== 'browser' && <span className="spacer" />}
          {term?.agent && <StateMark state={term.exitCode !== null ? 'exited' : term.agent.state} checks={term.checks} named />}
          {(tab.root.type === 'split' || term) && <>
          <Tool
            icon="expand"
            title={hint('terminal.expandPane')}
            onClick={() => {
              focus()
              action('terminal.expandPane')
            }}
          />
          <Menu title={'Pane actions for ' + title}>
            <PaneCommands terminal={!!term} />
          </Menu>
          {content.kind === 'browser' && <Tool
            icon="close"
            title={hint('terminal.closePane')}
            onClick={() => {
              focus()
              action('terminal.closePane')
            }}
          />}
          </>}
        </div>
      )}
      {term && term.exitCode !== null && (
        <div className="exit-message" role="status">
          {term.exitCode === -1 ? 'The session was lost' : 'Exited · ' + term.exitCode}
        </div>
      )}
      <Suspense fallback={<div className="empty quiet" role="status">Opening…</div>}>
      {term ? (
        <>
          {delivery && !delivery.submitted && delivery.terminalId === term.id && <div className="notice" role="status">
            <span>The review is in the message box. Press Enter to send it.</span>
            <button onClick={() => run(hive.review.removeComments(worktree, delivery.commentIds).then(() => useReviewDelivery.getState().clear(worktree)))}>Clear comments</button>
            <button onClick={() => useReviewDelivery.getState().clear(worktree)}>Dismiss</button>
          </div>}
          {draft && <div className="notice" role="status">
            <span>Your comment is in the message box. Press Enter to send it.</span>
            <button onClick={() => clearDraft(term.id)}>Dismiss</button>
          </div>}
          <Screen id={term.id} focused={focused} light={light} />
          <FindBar id={term.id} anchor={anchor} />
        </>
      ) : content.kind === 'file' ? (
        <FilePane worktree={worktree} path={content.path} tabId={tab.id} focused={focused} />
      ) : content.kind === 'diff' ? (
        <DiffPane worktree={worktree} path={content.path} source={content.source} pane={node.id} />
      ) : content.kind === 'review' ? <ReviewPane key={worktree} worktree={worktree} /> : content.kind === 'browser' ? <BrowserPane key={content.pageId} worktree={worktree} pageId={content.pageId} url={content.url} tab={tab} pane={node.id} focused={focused} /> : null}
      </Suspense>
    </section>
  )
}
export function PaneTree({ node, ...props }: { node: PaneNode } & Props) {
  const ref = useRef<HTMLDivElement>(null)
  if (node.type === 'leaf') return <Pane node={node} {...props} />
  const row = node.direction === 'row'
  return (
    <div
      className={'split ' + node.direction}
      ref={ref}
      style={{
        [row ? 'gridTemplateColumns' : 'gridTemplateRows']:
          `minmax(0,${node.ratio}fr) 1px minmax(0,${1 - node.ratio}fr)`
      }}
    >
      <PaneTree key={node.children[0].id} node={node.children[0]} {...props} />
      <Divider
        vertical={row}
        label="Resize split"
        min={0.1}
        max={0.9}
        value={node.ratio}
        measure={(e) => {
          const box = ref.current!.getBoundingClientRect()
          return row ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height
        }}
        change={(ratio) =>
          editTab(props.worktree, props.tab.id, (t) => ({
            ...t,
            root: transform(t.root, (n) => (n.type === 'split' && n.id === node.id ? { ...n, ratio } : n))!
          }))
        }
      />
      <PaneTree key={node.children[1].id} node={node.children[1]} {...props} />
    </div>
  )
}
