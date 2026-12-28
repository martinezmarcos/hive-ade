import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BOARD_COLUMNS, cardPull, MAX_CARD_TITLE, type BoardColumn, type Card, type Project, type PullRequest, type TerminalInfo } from '@shared/contract'
import { hive } from '../api'
import { newCard, openCardAgent, placeCard, reviewCard, startCard, useBoard, watchOverlaps } from '../state/board'
import { canStart, cardStatus, COLUMN_NAMES, samePlaces, sharedLabel, sharedWith, shownCards, stepBefore, withMoves, type Move, type Shared } from '../state/boardRules'
import { run, useData } from '../state/data'
import { useHarnesses } from '../state/harnesses'
import { addProject, removeTree } from '../state/projects'
import { usePulls } from '../state/pulls'
import { ago } from '../state/time'
import { WorkerMark } from './BotFace'
import { CardDialog, type Editing } from './CardDialog'
import { nextColumn, useCardDrag } from './cardDrag'
import { Choice } from './Choice'
import { ask } from './Dialogs'
import { useGlide } from './glide'
import { Icon, Tool } from './Icons'
import { LoadNote } from './LoadNote'
import { Menu, openMenu } from './Menu'
import { showPull } from './PullRequests'
import { ScrollArea } from './ScrollArea'
import { ServiceMark } from './ServiceMark'

/** What a card shows that is not in the card. */
type Around = { project: Project | undefined; terminal: TerminalInfo | undefined; pull: PullRequest | undefined; tree: Project['worktrees'][number] | undefined; worker: string; starting: boolean; shared: Shared[] }

const EMPTY: Record<BoardColumn, string> = {
  todo: 'Write down what has to be done. Start a card, and an agent works on it in a worktree of its own.',
  doing: 'Cards come here when their agent works.',
  review: 'When an agent finishes, its card waits here for you.',
  done: 'Cards come here when their pull request is merged, or when you move them.'
}

async function removeCards(cards: Card[], title: string) {
  if (await ask({ title, message: 'Worktrees, branches and open agents stay.', submit: 'Remove', danger: true }))
    await hive.board.remove(cards.map(c => c.id))
}

export function Board() {
  const { cards, overlaps, loaded, failure, starting, projectId, query } = useBoard()
  const { projects, terminals, agents } = useData()
  const harnesses = useHarnesses(s => s.harnesses)
  const pulls = usePulls(s => s.state?.pulls)
  const root = useRef<HTMLElement>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [said, say] = useState('')
  /** Moving to another column makes a new element, and the keyboard would be left nowhere. */
  const refocus = useRef<string | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) tick(n => n + 1) }, 15_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(watchOverlaps, [])

  const project = projects.find(p => p.id === projectId)
  const move = (to: Move, byHand = false) => {
    const now = useBoard.getState().cards
    const next = withMoves(now, [to])
    if (samePlaces(now, next)) return
    if (byHand) {
      refocus.current = to.id
      const column = next.filter(c => c.column === to.column)
      say(`${next.find(c => c.id === to.id)!.title}: ${COLUMN_NAMES[to.column]}, ${column.findIndex(c => c.id === to.id) + 1} of ${column.length}`)
    }
    run(placeCard(to))
  }
  const { drag, press } = useCardDrag(root, move)
  const shown = useMemo(() => shownCards(drag ? withMoves(cards, [drag]) : cards, project?.id ?? null, query), [cards, drag, project?.id, query])
  useGlide(root, `${loaded}:${project?.id}:${query}`)
  useLayoutEffect(() => {
    if (!refocus.current) return
    focusCard(root.current, refocus.current)
    refocus.current = null
  }, [cards])

  const around = (card: Card): Around => {
    const project = projects.find(p => p.id === card.projectId)
    const tree = project?.worktrees.find(w => w.id === card.worktreeId)
    const branch = card.branch && (tree?.branch ?? card.branch)
    return {
      project, tree, starting: starting.includes(card.id), shared: sharedWith(card, overlaps, cards),
      terminal: terminals.find(t => t.id === card.terminalId),
      pull: cardPull(card, branch, pulls ?? []),
      worker: (card.harnessId && harnesses.find(h => h.id === card.harnessId)?.name) || (agents.find(a => a.id === card.agentId)?.name ?? card.agentId)
    }
  }
  const open = editing?.id ? cards.find(c => c.id === editing.id) : undefined
  // Removed, here or by something else.
  useEffect(() => { if (editing?.id && !open) setEditing(null) }, [editing?.id, open])

  return (
    <main className="view board" aria-label="Board" ref={root}>
      <header className="view-head">
        <h1>Board</h1>
        {!!projects.length && <>
          <Choice label="Project" value={project?.id ?? ''} onChange={id => useBoard.setState({ projectId: id || null })}
            options={[{ value: '', label: 'All projects', icon: <Icon name="folder" size={14} /> }, ...projects.map(p => ({ value: p.id, label: p.name, icon: <ProjectDot project={p} /> }))]} />
          <span className="spacer" />
          <input type="search" className="board-search" aria-label="Find cards" placeholder="Find cards" value={query} spellCheck={false}
            onChange={e => useBoard.setState({ query: e.target.value })}
            onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); useBoard.setState({ query: '' }) } }} />
          <button disabled={!loaded} onClick={() => setEditing({ id: null, input: newCard() })}><Icon name="add" size={14} />New card</button>
        </>}
      </header>
      {!loaded ? <LoadNote failure={failure} loading="Loading board…" /> : !projects.length ? (
        <div className="view-column">
          <p className="view-lead">Add a project first. The agents of the cards work in it.</p>
          <button className="primary" onClick={() => run(addProject())}>Add project folder</button>
        </div>
      ) : (
        <div className="board-columns">
          {BOARD_COLUMNS.map(column => {
            const mine = shown.filter(c => c.column === column)
            const all = cards.filter(c => c.column === column).length
            return (
              <section key={column} data-column={column} aria-label={COLUMN_NAMES[column]} className={drag?.column === column ? 'target' : ''}>
                <header>
                  <h2>{COLUMN_NAMES[column]}</h2>
                  <small>{mine.length}</small>
                  <span className="spacer" />
                  {column === 'done' && !!mine.length && (
                    <Menu title="Manage done cards">
                      <button onClick={() => run(removeCards(mine, mine.length === 1 ? 'Remove the done card?' : `Remove ${mine.length} done cards?`))}>Clear done</button>
                    </Menu>
                  )}
                </header>
                <ScrollArea className="board-list">
                  {mine.map(card => (
                    <CardTile key={card.id} card={card} column={mine} around={around(card)} dragged={drag?.id === card.id} single={!!project}
                      press={press} move={to => move(to, true)} edit={() => setEditing({ id: card.id, input: card })} />
                  ))}
                  {!mine.length && <p className="board-empty">{all && query.trim() ? 'No cards match.' : EMPTY[column]}</p>}
                </ScrollArea>
                {column === 'todo' && <QuickAdd />}
              </section>
            )
          })}
        </div>
      )}
      <p className="board-said" role="status">{said}</p>
      {editing && (!editing.id || open) && (
        <CardDialog key={editing.id ?? 'new'} editing={editing} card={open} close={() => setEditing(null)}
          actions={open && <CardActions card={open} around={around(open)} left={() => setEditing(null)} />} />
      )}
    </main>
  )
}

const ProjectDot = ({ project }: { project: Project | undefined }) => <i className="board-dot" style={{ background: project?.color ?? 'var(--faint)' }} />

function focusCard(root: HTMLElement | null, id: string | undefined) {
  const card = id && root?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"] .board-open`)
  if (!card) return
  card.focus({ preventScroll: true })
  card.closest('[data-card]')!.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

type TileProps = {
  card: Card; column: Card[]; around: Around; dragged: boolean
  /** Only one project is on screen, so its name says nothing. */
  single: boolean
  press: ReturnType<typeof useCardDrag>['press']; move: (to: Move) => void; edit: () => void
}
function CardTile({ card, column, around, dragged, single, press, move, edit }: TileProps) {
  const { project, terminal, pull, tree, worker, starting, shared } = around
  const status = cardStatus(card, terminal, starting)
  const since = terminal?.agent?.since
  const age = since === undefined ? 'now' : ago(since)
  const start = canStart(terminal) && card.column !== 'done'
  const step = (by: -1 | 1) => {
    const beforeId = stepBefore(column, card.id, by)
    return beforeId === undefined ? undefined : () => move({ id: card.id, column: card.column, beforeId })
  }
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const way = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
    if (!way || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    const [across, along] = way as [-1 | 0 | 1, -1 | 0 | 1]
    if (e.altKey) {
      if (along) return step(along)?.()
      const to = nextColumn(card.column, across as -1 | 1)
      return to && move({ id: card.id, column: to, beforeId: useBoard.getState().cards.find(c => c.column === to)?.id ?? null })
    }
    const board = e.currentTarget.closest<HTMLElement>('.board')!
    if (along) return focusCard(board, column[column.indexOf(card) + along]?.id)
    // The closest one at the same height, in the next column that has any.
    const top = e.currentTarget.getBoundingClientRect().top
    for (let to = nextColumn(card.column, across as -1 | 1); to; to = nextColumn(to, across as -1 | 1)) {
      const others = [...board.querySelectorAll<HTMLElement>(`[data-column=${to}] [data-card]`)]
      if (!others.length) continue
      const away = (el: HTMLElement) => Math.abs(el.getBoundingClientRect().top - top)
      return focusCard(board, others.reduce((best, el) => (away(el) < away(best) ? el : best)).dataset.card)
    }
  }
  const menu: ReactNode = <>
    <button onClick={edit}>Edit card</button>
    {tree && <button onClick={() => run(reviewCard(tree.id))}>Review changes</button>}
    <hr />
    {BOARD_COLUMNS.filter(c => c !== card.column).map(to => (
      <button key={to} onClick={() => move({ id: card.id, column: to, beforeId: useBoard.getState().cards.find(c => c.column === to)?.id ?? null })}>Move to {COLUMN_NAMES[to]}</button>
    ))}
    <button disabled={!step(-1)} onClick={step(-1)}>Move up</button>
    <button disabled={!step(1)} onClick={step(1)}>Move down</button>
    <hr />
    {tree && !tree.isPrimary && <button onClick={() => run(removeTree(tree))}>Remove worktree…</button>}
    <button disabled={starting} onClick={() => run(removeCards([card], `Remove ${card.title}?`))}>Remove card…</button>
  </>
  return (
    <article data-card={card.id} data-glide={card.id} className={['board-card', status?.tone, dragged && 'dragged'].filter(Boolean).join(' ')}
      onPointerDown={e => press(e, card.id)} onContextMenu={e => openMenu(e, menu)}>
      <div className="board-card-head">
        <button className="board-open" title={card.title} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" onClick={edit} onKeyDown={keys}>{card.title}</button>
        <Menu title={'Manage ' + card.title}>{menu}</Menu>
      </div>
      {(!single || card.item || pull) && (
        <p className="board-meta">
          {!single && <span title={project?.path}><ProjectDot project={project} />{project?.name ?? 'Project removed'}</span>}
          {card.item && <span><ServiceMark provider={card.item.provider} size={12} />{card.item.key}</span>}
          {pull && <button className="link" title={pull.title} onClick={() => showPull(pull)}><Icon name="pullRequest" size={12} />#{pull.number}{pull.state === 'merged' ? ' merged' : pull.checks === 'failing' ? ' failing' : ''}</button>}
        </p>
      )}
      {!!shared.length && (
        <button className="board-shared" title={shared.map(s => `${s.card.title}\n${s.files.slice(0, 8).map(f => '  ' + f).join('\n')}${s.files.length > 8 ? `\n  and ${s.files.length - 8} more` : ''}`).join('\n')} onClick={edit}>
          <Icon name="warning" size={13} /><span>{sharedLabel(shared)}</span>
        </button>
      )}
      <footer>
        <span className="board-worker" title={worker}><WorkerMark botId={card.harnessId} agent={card.agentId} size={14} /><span>{status ? status.label : worker}</span>
          {status && status.tone !== 'quiet' && !starting && age !== 'now' && <time dateTime={new Date(since!).toISOString()}>{age}</time>}
        </span>
        {start ? <button disabled={starting || !project} onClick={() => run(startCard(card.id))}>{card.startedAt === null ? 'Start' : 'Start again'}</button>
          : terminal && <button onClick={() => run(openCardAgent(card))}>Open</button>}
      </footer>
    </article>
  )
}

/** Files listed for each card. The rest are counted. */
const MAX_SHARED = 12

/** What can be done with a card that was started, inside its dialog. */
function CardActions({ card, around: { terminal, pull, tree, shared }, left }: { card: Card; around: Around; left: () => void }) {
  const leave = (task: () => Promise<unknown>) => () => { left(); run(task()) }
  if (!tree && !pull && canStart(terminal)) return null
  return <>
    {!!shared.length && <section className="board-shared-files" aria-label="Files also changed in other cards">
      <p><Icon name="warning" size={14} />Other cards changed the same files. They may conflict when you merge.</p>
      <ul>{shared.map(s => <li key={s.card.id}><strong>{s.card.title}</strong>
        {s.files.slice(0, MAX_SHARED).map(f => <code key={f}>{f}</code>)}
        {s.files.length > MAX_SHARED && <small>and {s.files.length - MAX_SHARED} more</small>}</li>)}</ul>
    </section>}
    <div className="board-actions">
    {tree && <span title={tree.path}><Icon name="branch" size={14} />{tree.branch ?? tree.name}</span>}
    <span className="spacer" />
    {!canStart(terminal) && <button type="button" onClick={leave(() => openCardAgent(card))}>Open agent</button>}
    {tree && <button type="button" onClick={leave(() => reviewCard(tree.id))}>Review changes</button>}
    {pull && <button type="button" onClick={() => { left(); showPull(pull) }}>PR #{pull.number}</button>}
    </div>
  </>
}

function QuickAdd() {
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const add = async () => {
    if (busy || !title.trim()) return
    setBusy(true)
    try {
      await hive.board.save(null, { ...newCard(), title })
      setTitle('')
      // A new card goes last.
      requestAnimationFrame(() => field.current?.closest('section')?.querySelector('.scroll-viewport')?.scrollTo({ top: 1e6, behavior: 'smooth' }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="board-add" onSubmit={e => { e.preventDefault(); run(add()) }}>
      <Icon name="add" size={14} />
      <input ref={field} aria-label="Add a card" placeholder="Add a card" value={title} maxLength={MAX_CARD_TITLE} readOnly={busy} onChange={e => setTitle(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') setTitle('') }} />
      {!!title.trim() && <Tool icon="check" title="Add card" type="submit" />}
    </form>
  )
}
