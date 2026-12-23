import { showPull } from './PullRequests'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import type { AgentActivity, OpenBotAgent, OpenBotState, PullRequest } from '@shared/contract'
import { run } from '../state/data'
import { activityState, activityTimeLabel, chooseFlow, ended, flowCounts, flowRows, flowTiles, importantAgent, pullSubtitle, questionsFor, quietProjectForChoice, rootAgents, stateLabel, subagents, subtitle, visiblePulls, working, type FlowChoice, type FlowGroup, type FlowRow } from '../state/flow'
import { showSession } from '../state/projects'
import { FlowQuestion, FlowStep, StateIcon } from './FlowActivity'
import { Icon } from './Icons'
import { OpenBotFace } from './OpenBotFace'
import { groupOpenBotAgents, openBotAgents, openBotRowId, showsOpenBot } from '../state/openbotRules'
import { clearOpenBotReveal, useOpenBotReveal, useOpenBotCurrent } from '../state/openbot'
import { OpenBotRequests, SendToOpenBot } from './OpenBotActions'
import { worktreeDraft } from '../state/openbotActions'
import { OpenBotChat, emptyDraft, type ChatDraft } from './OpenBotChat'
import { OpenBotRoom } from './OpenBotRoom'
import { OpenBotGroup, GroupPicture } from './OpenBotGroup'
import { groupSummary, orderGroups } from '../state/openbotGroups'
import { roomRowId, threadLabels } from '../state/openbotChat'
import { OpenBotGuideCard } from './OpenBotGuide'

function rowDetail(row: FlowRow) {
  const a = importantAgent(row.agents)
  if (a) return { state: activityState(a), text: stateLabel(a) + ' · ' + a.title }
  const p = row.pulls[0]
  if (p) return { state: ended(p) ? 'idle' : 'pull', text: 'PR ' + p.number + ' · ' + pullSubtitle(p) }
  return { state: 'idle', text: 'Nothing running' }
}
type WorktreeRowProps = { row: FlowRow; current: boolean; choose: (row: FlowRow) => void }
// Rows are built again with every step an agent takes. Only what a row shows, and the agent a click opens, count as a change.
const WorktreeRow = memo(function WorktreeRow({ row, current, choose }: WorktreeRowProps) {
  const detail = rowDetail(row)
  return <li className="flow-rail-item">
    <button className="flow-worktree-row" aria-current={current ? 'true' : undefined} onClick={() => choose(row)}>
      <StateIcon state={detail.state}/>
      <span className="flow-row-label"><strong title={row.name}>{row.name}</strong><small className={'flow-tone ' + detail.state} title={detail.text}>{detail.text}</small></span>
    </button>
  </li>
}, (a, b) => {
  const before = rowDetail(a.row), after = rowDetail(b.row)
  return a.current === b.current && a.choose === b.choose && a.row.id === b.row.id && a.row.name === b.row.name &&
    before.state === after.state && before.text === after.text && importantAgent(a.row.agents)?.id === importantAgent(b.row.agents)?.id
})
// The clock of the agent ticks every second. What is memoized here stays out of it, so scrolling never waits for it.
const Worktrees = memo(function Worktrees({ groups, selected, userRowId, choose, openbot, bots, selectedBot, chooseBot, now, roomId, chooseRoom }: { roomId?: string; chooseRoom: (id: string) => void; groups: FlowGroup[]; selected?: FlowRow; userRowId: string | null; choose: (row: FlowRow) => void; openbot: OpenBotState | null; bots: OpenBotAgent[]; selectedBot?: OpenBotAgent; chooseBot: (a: OpenBotAgent) => void; now: number }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const rows = flowRows(groups)
  const quietProject = quietProjectForChoice(groups, selected?.id, userRowId)
  useEffect(() => {
    if (quietProject) setExpanded(old => new Set([...old, quietProject]))
  }, [quietProject, selected?.id])
  const [botExpanded, setBotExpanded] = useState(false)
  const botGroups = groupOpenBotAgents(bots, now)
  const selectedThread = openbot?.threads.find(thread => roomRowId('thread', thread.id) === roomId)
  const selectedQuiet = botGroups.quiet.some(a => (selectedBot?.id === a.id && userRowId === openBotRowId(a.id)) || selectedThread?.agentId === a.id)
  useEffect(() => { if (selectedQuiet) setBotExpanded(true) }, [selectedQuiet, selectedBot?.id, selectedThread?.id])
  const counts = flowCounts(rows, bots)
  const renderBot = (bot: OpenBotAgent) => {
    // Whatever it waits for matters more than where it works.
    const workingGroups = openbot?.status === 'running' && bot.state === 'working' ? openbot.channels.filter(g => g.working.includes(bot.id)) : []
    const detail = workingGroups.length ? 'Working · in ' + workingGroups.map(g => g.name).join(', ') : [stateLabel(bot), bot.task].filter(Boolean).join(' · ')
    const threads = openbot?.threads.filter(thread => thread.agentId === bot.id) ?? []
    return <li key={bot.id} className="flow-rail-item">
      <button className="flow-worktree-row" aria-current={selectedBot?.id === bot.id ? 'true' : undefined} onClick={() => chooseBot(bot)}>
        <StateIcon state={activityState(bot)}/>
        <span className="flow-row-label"><strong title={bot.name}>{bot.name}</strong><small className={'flow-tone ' + activityState(bot)} title={detail}>{detail}</small></span>
        {!!bot.unread && <small className="sidebar-agent-unread" aria-label={bot.unread + ' unread'}>{bot.unread}</small>}
        <OpenBotFace avatar={bot.avatar}/>
      </button>
      {!!threads.length && <details className="openbot-thread-list" open={threads.some(thread => roomRowId('thread', thread.id) === roomId) || undefined}>
        <summary>{threads.length} {threads.length === 1 ? 'thread' : 'threads'}</summary>
        {threads.map(thread => <button key={thread.id} className="flow-worktree-row" aria-current={roomId === roomRowId('thread', thread.id) ? 'true' : undefined} onClick={() => chooseRoom(roomRowId('thread', thread.id))}>
          <StateIcon state={thread.state}/><span className="flow-row-label"><strong title={thread.title}>{thread.title}</strong><small className={'flow-tone ' + thread.state}>{threadLabels[thread.state]}</small></span>
        </button>)}
      </details>}
    </li>
  }
  const renderRow = (row: FlowRow) => <WorktreeRow key={row.id} row={row} current={row.id === selected?.id} choose={choose}/>
  return <section className="flow-tile flow-worktrees">
    <header className="flow-tile-head"><h2>Worktrees</h2><div className="flow-counts">{counts.filter(c => c.count > 0).map(c =>
      <span key={c.state} className={'flow-tone ' + c.state} title={c.label + ': ' + c.count}><StateIcon state={c.state}/><span className="flow-sr">{c.label}: </span>{c.count}</span>)}</div></header>
    <div className="flow-worktree-scroll">
      {groups.filter(g => g.active.length || g.quiet.length).map(group => <section key={group.project.id} className="flow-project">
        <h3><i aria-hidden="true"/>{group.project.name}</h3>
        <ul className="flow-rail">
          {group.active.map(renderRow)}
          {!!group.quiet.length && <li className="flow-rail-item">
            <button className="flow-quiet-button" aria-expanded={expanded.has(group.project.id)} onClick={() => setExpanded(old => {
              const next = new Set(old)
              if (next.has(group.project.id)) next.delete(group.project.id)
              else next.add(group.project.id)
              return next
            })}><Icon name={expanded.has(group.project.id) ? 'up' : 'down'} size={15}/>{group.quiet.length} quiet</button>
          </li>}
          {expanded.has(group.project.id) && group.quiet.map(renderRow)}
        </ul>
      </section>)}
      {showsOpenBot(openbot) && (openbot?.status === 'unreadable'
        ? <p className="flow-muted flow-openbot-note">Hive can't read this version of OpenBot</p>
        : <section className={'flow-project flow-openbot' + (bots.length ? '' : ' empty-bot')}>
          <h3><i aria-hidden="true"/>OpenBot {openbot?.status === 'closed' && <small className="flow-muted">Not running</small>}</h3>
          {!!openbot?.channels.length && <><h3 className="openbot-channel-label">Groups</h3><ul className="flow-rail">{orderGroups(openbot.channels, openbot.status === 'closed').map(group => <li key={group.id} className="flow-rail-item"><button className="flow-worktree-row" aria-current={roomId === roomRowId('channel', group.id) ? 'true' : undefined} onClick={() => chooseRoom(roomRowId('channel', group.id))}>
            <StateIcon state={openbot.status !== 'closed' && group.working.length ? 'working' : 'idle'}/><span className="flow-row-label"><strong title={group.name}>{group.name}</strong><small title={groupSummary(group, openbot.status === 'closed')}>{groupSummary(group, openbot.status === 'closed')}</small></span>
            {!!group.unread && <span className="sidebar-agent-unread">{group.unread}</span>}<GroupPicture group={group} agents={bots}/>
          </button></li>)}</ul>{!!bots.length && <h3 className="openbot-channel-label">Agents</h3>}</>}
          {(botGroups.active.length > 0 || botGroups.quiet.length > 0) && <ul className="flow-rail">
            {botGroups.active.map(renderBot)}
            {!!botGroups.quiet.length && <li className="flow-rail-item"><button className="flow-quiet-button" aria-expanded={botExpanded} onClick={() => setBotExpanded(old => !old)}><Icon name={botExpanded ? 'up' : 'down'} size={15}/>{botGroups.quiet.length} quiet</button></li>}
            {botExpanded && botGroups.quiet.map(renderBot)}
          </ul>}
        </section>)}
    </div>
    {/* Outside what scrolls: whoever does not know about it would not look for it. */}
    {openbot && <OpenBotGuideCard state={openbot}/>}
  </section>
})
function ChangesSummary({ row }: { row: FlowRow }) {
  const changes = row.tree?.changes
  return changes ? <span className="flow-delta"><span className="flow-added">+{changes.additions}</span><span className="flow-removed">−{changes.deletions}</span></span> : null
}
function Changes({ row }: { row: FlowRow }) {
  const changes = row.tree!.changes!
  const total = changes.additions + changes.deletions
  return <section className="flow-tile flow-changes">
    <h2>Changes in {row.name}</h2>
    <div className="flow-change-line"><strong>{changes.files} {changes.files === 1 ? 'file' : 'files'}</strong><ChangesSummary row={row}/></div>
    {total > 0 && <div className="flow-change-bar" aria-label={changes.additions + ' added, ' + changes.deletions + ' removed'}>
      <i style={{ flex: changes.additions }}/><i style={{ flex: changes.deletions }}/></div>}
  </section>
}
const PullRow = memo(function PullRow({ pull, project }: { pull: PullRequest; project?: string }) {
  return <button className="flow-pull-row" onClick={() => showPull(pull)} title={'View pull request #' + pull.number}>
    <span className={'flow-tone ' + (ended(pull) ? 'idle' : 'pull')}><Icon name="pullRequest" size={16}/></span>
    <span className="flow-row-label"><strong title={pull.title}>{pull.title}</strong><small>PR {pull.number} · {pullSubtitle(pull)}{project && ' · ' + project}</small></span>
  </button>
})
const Pulls = memo(function Pulls({ groups, pulls }: { groups: FlowGroup[]; pulls: PullRequest[] }) {
  return <section className="flow-tile flow-pulls"><h2>Pull requests</h2><div className="flow-pull-list">{visiblePulls(pulls).map(p => <PullRow key={p.projectId + ':' + p.number} pull={p} project={groups.find(g => g.project.id === p.projectId)?.project.name}/>)}</div></section>
})
function MainTile({ row, agent, choose, now }: { row: FlowRow; agent?: AgentActivity; choose: (row: FlowRow, a?: AgentActivity) => void; now: number }) {
  const parent = row.agents.find(a => a.id === agent?.parentId)
  const roots = rootAgents(row)
  return <section className="flow-tile flow-main" key={row.id + '/' + (agent?.id ?? '')}>
    <header className="flow-tile-head">
      <span className="flow-breadcrumb" title={row.project.name + ' / ' + row.name}><Icon name="branch" size={16}/><span>{row.project.name} / {row.name}</span></span>
      <ChangesSummary row={row}/>
    </header>
    {parent && <button className="flow-back" onClick={() => choose(row, parent)}><Icon name="chevron" size={14}/> Back to {parent.title}</button>}
    {roots.length > 1 && <div className="flow-agent-switch" aria-label="Agents">{roots.map(a => <button key={a.id} aria-pressed={agent?.id === a.id} onClick={() => choose(row, a)}><StateIcon state={activityState(a)}/>{a.title}</button>)}</div>}
    {agent ? <>
      <div className="flow-main-title">
        <span className={'flow-tone flow-state-label ' + activityState(agent)}><StateIcon state={activityState(agent)}/>{activityTimeLabel(agent, now)}</span>
        <h2 className="flow-focus-target" tabIndex={-1} title={agent.title}>{agent.title}</h2>
        {agent.failure && <p className="flow-tone failed">{agent.failure}</p>}
      </div>
      {agent.question && <FlowQuestion key={agent.question.id} activity={agent}/>}
      {!!agent.steps.length && <ol className="flow-steps">{agent.steps.map(step => <FlowStep key={step.id} activity={agent} step={step} now={now}/>)}</ol>}
      <div className="flow-main-actions"><button className={agent.question ? "flow-button" : "flow-button flow-primary"} onClick={() => run(showSession(agent.worktreeId, agent.terminalId))}>Open terminal</button></div>
    </> : <div className="flow-main-title"><h2 className="flow-focus-target" tabIndex={-1} title={row.name}>{row.name}</h2><p className="flow-muted">Nothing running</p>{row.tree?.changes && <p className="flow-muted">{row.tree.changes.files} {row.tree.changes.files === 1 ? 'file' : 'files'} changed</p>}</div>}
    {row.tree && <SendToOpenBot draft={worktreeDraft(row.tree)}/>}
    {!agent && !!row.pulls.length && <div className="flow-associated-pulls">{row.pulls.map(p => <PullRow key={p.number} pull={p}/>)}</div>}
  </section>
}
function Next({ agent }: { agent: AgentActivity | OpenBotAgent }) {
  return <section className="flow-tile flow-next"><h2>Next</h2><ol>{agent.next.map((text, i) => <li key={i}><StateIcon state="idle"/>{text}</li>)}</ol></section>
}
function Subagents({ row, agent, choose }: { row: FlowRow; agent: AgentActivity; choose: (row: FlowRow, a: AgentActivity) => void }) {
  return <section className="flow-tile flow-subagents"><h2>Subagents</h2>
    {subagents(row, agent).map(a => <button key={a.id} className="flow-pull-row" onClick={() => choose(row, a)}>
      <StateIcon state={activityState(a)}/><span className="flow-row-label"><strong>{a.title}</strong><small>{stateLabel(a)}{working(a) || a.failure ? ' · ' + subtitle(a) : ''}</small></span>
    </button>)}
  </section>
}
function Needs({ rows, selected, choose, bots, selectedBot, chooseBot, status }: { rows: FlowRow[]; selected?: FlowRow; choose: (row: FlowRow, agent?: AgentActivity) => void; bots: OpenBotAgent[]; selectedBot?: OpenBotAgent; chooseBot: (a: OpenBotAgent) => void; status: OpenBotState['status'] | undefined }) {
  const items = [
    ...questionsFor(rows, selected?.id).map(item => ({ kind: 'hive' as const, ...item })),
    ...bots.filter(a => a.state === 'needs-input' && a.id !== selectedBot?.id).map(agent => ({ kind: 'openbot' as const, agent }))
  ].sort((a, b) => a.agent.since - b.agent.since)
  return <section className="flow-tile flow-needs">
    <h2 className="flow-focus-target flow-tone needs-input" tabIndex={-1}><StateIcon state="needs-input"/>Needs you</h2>
    {items.map(item => item.kind === 'openbot' ? <div key={openBotRowId(item.agent.id)} className="flow-need-item">
      <h3 className="openbot-name"><OpenBotFace avatar={item.agent.avatar}/><span>{item.agent.name}</span></h3><OpenBotRequests agent={item.agent} status={status}/>
      <button className="flow-branch-link" onClick={() => chooseBot(item.agent)}>OpenBot / {item.agent.name}</button>
    </div> : <div key={'hive:' + item.agent.id} className="flow-need-item">
      <h3>{item.agent.title}</h3>
      {item.agent.question ? <FlowQuestion key={item.agent.question.id} activity={item.agent}/> : <><p>Needs your input</p><button className="flow-button flow-primary" onClick={() => run(showSession(item.agent.worktreeId, item.agent.terminalId))}>Open terminal</button></>}
      <button className="flow-branch-link" onClick={() => choose(item.row, item.agent)} title={item.row.project.name + ' / ' + item.row.name}>{item.row.name}</button>
    </div>)}
  </section>
}
export function FlowDashboard({ groups, pulls, activityReady, openbot, openbotReady }: { groups: FlowGroup[]; pulls: PullRequest[]; activityReady: boolean; openbot: OpenBotState | null; openbotReady: boolean }) {
  const rows = useMemo(() => flowRows(groups), [groups])
  const bots = useMemo(() => openBotAgents(openbot), [openbot])
  const [drafts, setDrafts] = useState<Record<string, ChatDraft>>({})
  const [choice, setChoice] = useState<FlowChoice | null>(null)
  const [userRowId, setUserRowId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)
  const reveal = useOpenBotReveal(s => s.target)
  const room = openbot?.channels.find(channel => roomRowId('channel', channel.id) === choice?.rowId) ??
    openbot?.threads.find(thread => roomRowId('thread', thread.id) === choice?.rowId)
  const resolved = room ? choice : chooseFlow(rows, choice, bots, now)
  useEffect(() => {
    if (activityReady && openbotReady && (choice || resolved?.agentId) && (resolved?.rowId !== choice?.rowId || resolved?.agentId !== choice?.agentId)) setChoice(resolved)
    if (userRowId && resolved?.rowId !== userRowId) setUserRowId(null)
  }, [activityReady, openbotReady, resolved, choice, userRowId])
  useEffect(() => {
    if (!reveal || reveal.routineId !== null || !openbotReady) return
    const bot = bots.find(a => a.id === reveal.agentId)
    const group = openbot?.channels.find(g => g.id === reveal.groupId)
    if (bot || group) {
      const id = group ? roomRowId('channel', group.id) : openBotRowId(bot!.id)
      if (resolved?.rowId !== id || userRowId !== id) {
        setChoice({ rowId: id, agentId: bot?.id ?? null })
        setUserRowId(id)
        return
      }
      const heading = document.querySelector<HTMLElement>('.flow-main .flow-focus-target')
      heading?.scrollIntoView({ block: 'nearest' })
      heading?.focus({ preventScroll: true })
      clearOpenBotReveal(reveal)
    } else if (openbot?.status === 'absent' || openbot?.status === 'unreadable') clearOpenBotReveal(reveal)
  }, [reveal, bots, openbotReady, openbot, resolved?.rowId, userRowId])
  const row = rows.find(r => r.id === resolved?.rowId)
  const agent = row?.agents.find(a => a.id === resolved?.agentId)
  const bot = bots.find(a => openBotRowId(a.id) === resolved?.rowId)
  useEffect(() => {
    useOpenBotCurrent.setState({ agentId: bot?.id ?? null, groupId: room && 'members' in room ? room.id : null })
    return () => useOpenBotCurrent.setState({ agentId: null, groupId: null })
  }, [bot?.id, room?.id])
  const tiles = flowTiles(row, agent, rows, pulls, bot, bots, showsOpenBot(openbot))
  const chooseRoom = useCallback((id: string) => {
    if (reveal && reveal.routineId === null) clearOpenBotReveal(reveal)
    setUserRowId(id)
    setChoice({ rowId: id, agentId: null })
    requestAnimationFrame(() => document.querySelector('.flow-main .flow-focus-target')?.scrollIntoView({ block: 'nearest' }))
  }, [reveal])
  useEffect(() => {
    function tick() { if (!document.hidden) setNow(Date.now()) }
    tick()
    if (!agent && !bots.length) return
    const timer = setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [agent?.id, agent?.state, bots.length])
  const choose = useCallback((row: FlowRow, a = importantAgent(row.agents)) => {
    if (reveal && reveal.routineId === null) clearOpenBotReveal(reveal)
    setUserRowId(row.id)
    setChoice({ rowId: row.id, agentId: a?.id ?? null })
  }, [reveal])
  const chooseBot = useCallback((a: OpenBotAgent) => {
    if (reveal && reveal.routineId === null) clearOpenBotReveal(reveal)
    setUserRowId(openBotRowId(a.id))
    setChoice({ rowId: openBotRowId(a.id), agentId: a.id })
    // With a single column the chat is far from the list.
    requestAnimationFrame(() => {
      const footer = document.querySelector('.openbot-chat-footer')
      const box = footer?.getBoundingClientRect()
      if (box && (box.top < 0 || box.bottom > innerHeight)) footer!.scrollIntoView({ block: 'end' })
    })
  }, [reveal])
  // The list only needs it to fold old agents. Every second would redraw all of it.
  const minute = Math.floor(now / 60_000) * 60_000
  const side = tiles.needs || tiles.changes || tiles.pulls
  const selectedAgent = agent ?? bot
  const calm = !!row && !selectedAgent?.question && !bot?.requests.length && !selectedAgent?.steps.length && !tiles.next && !tiles.subagents
  return <div className="flow-scroll"><div className={'flow-dashboard' + (side ? ' has-side' : '') + (calm ? ' is-calm' : '')}>
    {tiles.worktrees && <Worktrees groups={groups} selected={row} userRowId={userRowId} choose={choose} openbot={openbot} bots={bots} selectedBot={bot} chooseBot={chooseBot} now={minute} roomId={room ? resolved?.rowId : undefined} chooseRoom={chooseRoom}/>}
    {(tiles.main || room) && <div className="flow-middle">
      {room && openbot && ('members' in room ? <OpenBotGroup key={resolved?.rowId} group={room} state={openbot} chooseBot={chooseBot}/> : <OpenBotRoom key={resolved?.rowId} room={room} state={openbot} now={now} chooseBot={chooseBot}/>)}
      {row && <MainTile row={row} agent={agent} choose={choose} now={now}/>}
      {bot && openbot && <OpenBotChat key={bot.id} agent={bot} state={openbot} now={now} draft={drafts[bot.id] ?? emptyDraft} updateDraft={change => setDrafts(old => ({ ...old, [bot.id]: change(old[bot.id] ?? emptyDraft) }))}/>}
      {(tiles.next || tiles.subagents) && <div className="flow-extras" key={resolved?.rowId + '/' + selectedAgent?.id}>
        {tiles.next && selectedAgent && <Next agent={selectedAgent}/>}
        {tiles.subagents && row && agent && <Subagents row={row} agent={agent} choose={choose}/>}
      </div>}
    </div>}
    {side && <div className="flow-side">
      {tiles.needs && <Needs rows={rows} selected={row} choose={choose} bots={bots} selectedBot={bot} chooseBot={chooseBot} status={openbot?.status}/>}
      {tiles.changes && row && <Changes row={row} key={row.id}/>}
      {tiles.pulls && <Pulls groups={groups} pulls={pulls}/>}
    </div>}
    {!tiles.worktrees && !side && <p className="flow-muted">No worktrees yet.</p>}
  </div></div>
}
