import { memo, useEffect, useRef, useState } from 'react'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import type { OpenBotAgent, OpenBotChannel, OpenBotChat, OpenBotState, OpenBotTask } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { defaultGroupView, groupSummary, memberIds, memberTask, taskTree, teamIds, type GroupView, type TaskNode } from '../state/openbotGroups'
import { stepDuration } from '../state/flow'
import { roomAge } from '../state/openbotChat'
import { OpenBotFace } from './OpenBotFace'
import { StateIcon } from './FlowActivity'
import { OpenBotHistory } from './OpenBotHistory'
import { Prose } from './Prose'

/** The lead in front of another member, in the room of one face, so that names line up with those of agents. */
export function GroupPicture({ group, agents }: { group: OpenBotChannel; agents: OpenBotAgent[] }) {
  const [lead, other] = memberIds(group).map(id => agents.find(a => a.id === id)?.avatar)
  return <span className="openbot-group-picture" aria-hidden="true"><OpenBotFace avatar={other} size={13}/><OpenBotFace avatar={lead} size={15}/></span>
}

const MAX_FACES = 8
function GroupFaces({ group, agents }: { group: OpenBotChannel; agents: OpenBotAgent[] }) {
  const ids = memberIds(group)
  return <span className="openbot-group-faces" aria-hidden="true">{ids.slice(0, MAX_FACES).map(id => <OpenBotFace key={id} avatar={agents.find(a => a.id === id)?.avatar} size={20}/>)}{ids.length > MAX_FACES && <small>+{ids.length - MAX_FACES}</small>}</span>
}

function TaskTime({ task }: { task: OpenBotTask }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (task.startedAt === null || task.endedAt !== null || task.state !== 'working') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [task.startedAt, task.endedAt, task.state])
  if (task.startedAt === null) return null
  return <span>{stepDuration(Math.max(0, (task.endedAt ?? now) - task.startedAt))}</span>
}

const taskIcon = (state: OpenBotTask['state']) => state === 'paused' || state === 'cancelled' ? 'stopped' : state === 'waiting' || state === 'queued' ? 'idle' : state

function TaskDetail({ task }: { task: OpenBotTask }) {
  return <div className="openbot-task-detail"><Prose text={task.text}/>{task.expected && <><strong>Expected</strong><Prose text={task.expected}/></>}{task.error && task.state !== 'failed' && <p className="form-error">{task.error}</p>}</div>
}

function TaskRow({ node, group, agents, depth }: { node: TaskNode; group: OpenBotChannel; agents: OpenBotAgent[]; depth: number }) {
  const task = node.task
  const agent = agents.find(a => a.id === task.agentId)
  const waits = task.after.flatMap(id => {
    const dependency = group.tasks.find(t => t.id === id)
    return dependency && !['done', 'failed', 'cancelled'].includes(dependency.state) ? [dependency.title] : []
  })
  return <>
    <details className="openbot-task" style={{ marginInlineStart: Math.min(depth, 3) * 10 }}>
      <summary><StateIcon state={taskIcon(task.state)}/><span className="openbot-task-content">
        <strong title={task.title}>{task.title}</strong>
        <span className="openbot-task-meta"><span className={'flow-tone ' + taskIcon(task.state)}>{task.state[0]!.toUpperCase() + task.state.slice(1)}</span><span className="openbot-task-person"><OpenBotFace avatar={agent?.avatar} size={16}/>{agent?.name ?? 'Removed agent'}</span><TaskTime task={task}/>{task.tries > 1 && <span>try {task.tries}</span>}</span>
        {!!waits.length && <small title={waits.join(', ')}>after {waits.join(', ')}</small>}
        {task.state === 'failed' && task.error && <span className="form-error">{task.error}</span>}
      </span></summary>
      <TaskDetail task={task}/>
    </details>
    {node.children.map(child => <TaskRow key={child.task.id} node={child} group={group} agents={agents} depth={depth + 1}/>)}
  </>
}

function Request({ node, group, agents, latest }: { node: TaskNode; group: OpenBotChannel; agents: OpenBotAgent[]; latest: boolean }) {
  const [open, setOpen] = useState(latest)
  const task = node.task
  return <details className="openbot-request-block" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><StateIcon state={taskIcon(task.state)}/><span className="flow-row-label"><strong title={task.title}>{task.title}</strong><small>{[task.state[0]!.toUpperCase() + task.state.slice(1), task.startedAt === null ? 'Not started' : roomAge(task.startedAt, Date.now()), task.tries > 1 && 'try ' + task.tries].filter(Boolean).join(' · ')}</small>
      {task.state === 'failed' && task.error && <span className="form-error">{task.error}</span>}</span></summary>
    <details className="openbot-task"><summary><span className="flow-muted">What was asked</span></summary><TaskDetail task={task}/></details>
    {node.children.map(child => <TaskRow key={child.task.id} node={child} group={group} agents={agents} depth={0}/>)}
  </details>
}

const GroupTasks = memo(function GroupTasks({ group, agents }: { group: OpenBotChannel; agents: OpenBotAgent[] }) {
  return <div className="openbot-group-tasks">{!group.tasks.length && <p className="flow-muted">Nothing asked yet.</p>}{taskTree(group.tasks).map((node, i) => <Request key={node.task.id} node={node} group={group} agents={agents} latest={i === 0}/>)}</div>
})

const selectedViews = new Map<string, GroupView>()
export const OpenBotGroup = memo(function OpenBotGroup({ group, state, chooseBot }: { group: OpenBotChannel; state: OpenBotState; chooseBot: (agent: OpenBotAgent) => void }) {
  const closed = state.status === 'closed'
  const [view, setView] = useState(() => selectedViews.get(group.id) ?? defaultGroupView(group, closed))
  useEffect(() => { selectedViews.set(group.id, view) }, [group.id, view])
  const [chat, setChat] = useState<OpenBotChat | null>(null)
  const footer = useRef<HTMLElement>(null)
  const lead = state.agents.find(a => a.id === group.leadId)
  return <section className="flow-tile flow-main openbot-chat openbot-group">
    <header className="openbot-chat-head"><div>
      <h2 className="flow-focus-target" tabIndex={-1}>{group.name}</h2>
      {group.about && <p>{group.about}</p>}
    </div><div className="openbot-group-actions"><button className="flow-button" onClick={() => run(hive.openbot.open())}>{closed ? 'Open OpenBot' : 'Show OpenBot'}</button>
      {lead && <button className="flow-button" title="OpenBot accepts messages only for individual agents. Message the lead." onClick={() => { chooseBot(lead); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.openbot-chat-footer textarea')?.focus()) }}>Message {lead.name}</button>}</div>
      <div className="openbot-chat-meta"><GroupFaces group={group} agents={state.agents}/><span>{lead ? 'Led by ' + lead.name + ' · ' : ''}{groupSummary(group, closed)}</span></div>
    </header>
    <SegmentedControl className="segments" aria-label="Group view" value={view} onValueChange={value => { if (value) { setView(value as GroupView); selectedViews.set(group.id, value as GroupView) } }}>
      <SegmentedControlIndicator className="segment-mark"/>{(['Chat', 'Tasks', 'Team'] as const).map(item => <SegmentedControlItem key={item} value={item}>{item}</SegmentedControlItem>)}
    </SegmentedControl>
    {view === 'Tasks' && <GroupTasks group={group} agents={state.agents}/>}
    {view === 'Team' && <div className="openbot-team">{teamIds(group).map(id => {
      const agent = state.agents.find(a => a.id === id)
      const task = memberTask(group, id)
      return <button className="openbot-team-member" key={id} disabled={!agent} onClick={() => agent && chooseBot(agent)}>
        <OpenBotFace avatar={agent?.avatar}/><span><strong>{agent?.name ?? 'Removed agent'}{id === group.leadId && <small> · Lead</small>}</strong><small>{[agent?.role, agent?.model].filter(Boolean).join(' · ')}</small>
        {task && <small title={task.title}>{task.title}</small>}
        {!closed && (agent?.state === 'needs-input' ? <small className="flow-tone needs-input">Needs an answer</small> : group.working.includes(id) && <small className="flow-tone working">Working</small>)}</span>
      </button>
    })}</div>}
    {view === 'Chat' && <><OpenBotHistory kind="channel" id={group.id} version={group.chatVersion} state={state} now={Date.now()} working={!closed && !!group.working.length} chat={chat} setChat={setChat} footer={footer}/><footer ref={footer} className="openbot-chat-footer openbot-read-only"><p>Message the lead to ask the group.</p></footer></>}
  </section>
})
