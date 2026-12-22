import { useLayoutEffect, useRef, useState } from 'react'
import { useData, updateUi } from '../state/data'
import { revealOpenBot, useOpenBot, useOpenBotCurrent } from '../state/openbot'
import { cutSidebarAgents, openBotAgents, orderSidebarAgents, sidebarAgentState } from '../state/openbotRules'
import { useView } from '../state/view'
import { Icon } from './Icons'
import { OpenBotFace } from './OpenBotFace'
import { StateIcon } from './FlowActivity'
import { ScrollArea } from './ScrollArea'

export function SidebarAgents() {
  const sidebar = useData(s => s.ui!.leftSidebar)
  const { state, loaded, failure } = useOpenBot(sidebar.open)
  const current = useOpenBotCurrent(s => s.agentId)
  const view = useView(s => s.view)
  const [expanded, setExpanded] = useState(false)
  const [pointer, setPointer] = useState(false)
  const [focused, setFocused] = useState(false)
  const locked = useRef<string[]>([])
  const lockedMore = useRef(false)
  const agents = openBotAgents(state)
  const closed = state?.status === 'closed'
  const ordered = orderSidebarAgents(agents, closed)
  const cut = cutSidebarAgents(ordered, expanded, closed)
  const visible = pointer || focused
    ? locked.current.flatMap(id => agents.find(a => a.id === id) ?? [])
    : cut
  useLayoutEffect(() => {
    if (!pointer && !focused) {
      locked.current = cut.map(a => a.id)
      lockedMore.current = expanded || cut.length < agents.length
    }
  }, [pointer, focused, cut])
  if (!sidebar.open || !loaded || failure || !agents.length) return null
  const needs = closed ? 0 : agents.filter(a => a.state === 'needs-input').length
  const unread = agents.reduce((sum, a) => sum + a.unread, 0)
  const collapsed = !!sidebar.agentsCollapsed
  const toggle = () => updateUi({ leftSidebar: { ...sidebar, agentsCollapsed: !collapsed } })
  return <section className="sidebar-agents" aria-label="Agents"
    onPointerEnter={() => setPointer(true)} onPointerLeave={() => setPointer(false)}
    onFocusCapture={() => setFocused(true)}
    onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}>
    <header className="side-heading">
      <h2><button className="sidebar-agents-heading" aria-expanded={!collapsed} onClick={toggle}>
        <Icon name={collapsed ? 'chevron' : 'down'} size={13}/><span className="sidebar-agent-name">Agents</span>
        {closed && <small>Not running</small>}
        {collapsed && <>
          {!!needs && <span className="sidebar-agent-status" title={needs + ' need an answer'}><StateIcon state="needs-input"/><span className="flow-sr">{needs} need an answer</span>{needs}</span>}
          {!!unread && <span className="sidebar-agent-unread" title={unread + ' unread'} aria-label={unread + ' unread'}>{unread}</span>}
        </>}
      </button></h2>
    </header>
    {!collapsed && <ScrollArea className="sidebar-agent-list">
      {visible.map(agent => {
        const status = sidebarAgentState(agent, closed)
        return <button key={agent.id} className="session-link sidebar-agent-row"
          aria-current={view === 'flow' && current === agent.id}
          aria-label={agent.name + ', ' + status.label} title={agent.name + ' · ' + status.label}
          onClick={() => revealOpenBot({ agentId: agent.id, routineId: null })}>
          <OpenBotFace avatar={agent.avatar} size={20}/><span className="sidebar-agent-name">{agent.name}</span>
          {['needs-input', 'working', 'failed'].includes(status.state) && <StateIcon state={status.state}/>}
          {!!status.unread && <span className="sidebar-agent-unread">{status.unread}</span>}
        </button>
      })}
      {(pointer || focused ? lockedMore.current : expanded || cut.length < agents.length) && <button className="session-link sidebar-agent-more" aria-expanded={expanded} onClick={() => {
        const next = !expanded
        locked.current = cutSidebarAgents(ordered, next, closed).map(a => a.id)
        setExpanded(next)
      }}>{expanded ? 'Show fewer' : 'Show all (' + agents.length + ')'}</button>}
    </ScrollArea>}
  </section>
}
