import { useState } from 'react'
import type { AgentState } from '@shared/contract'
import { run, updateUi, useData } from '../state/data'
import { botState, isTeam } from '../state/harnessRules'
import { harnessesFor, openBot, placeForBot, useHarnesses } from '../state/harnesses'
import { addTerminal } from '../state/layout'
import { showView } from '../state/view'
import { BotFace } from './BotFace'
import { StateIcon } from './FlowActivity'
import { Icon } from './Icons'
import { openMenu } from './Menu'
import { ScrollArea } from './ScrollArea'

const SHOWN = 5
const LABELS: Record<AgentState, string> = { 'needs-input': 'Needs you', working: 'Working', done: 'Finished', idle: 'Open', starting: 'Starting', exited: 'Exited' }

/** The user's bots and teams, one press away from where each was left. In their own order, so they stay in place. */
export function SidebarBots() {
  const sidebar = useData(s => s.ui!.leftSidebar)
  const terminals = useData(s => s.terminals)
  const bots = useHarnesses(s => s.harnesses)
  const [all, setAll] = useState(false)
  if (!sidebar.open || !bots.length) return null
  const collapsed = !!sidebar.botsCollapsed
  const states = new Map(bots.map(b => [b.id, botState(b.id, terminals)]))
  const needs = [...states.values()].filter(state => state === 'needs-input').length
  return <section className="sidebar-agents sidebar-bots" aria-label="Bots">
    <header className="side-heading">
      <h2><button className="sidebar-agents-heading" aria-expanded={!collapsed} onClick={() => updateUi({ leftSidebar: { ...sidebar, botsCollapsed: !collapsed } })}>
        <span>Bots</span><Icon name={collapsed ? 'chevron' : 'down'} size={13} /><span className="spacer" />
        {collapsed && !!needs && <span className="sidebar-agent-status" title={needs + ' need you'}><StateIcon state="needs-input" /><span className="flow-sr">{needs} need you</span>{needs}</span>}
      </button></h2>
    </header>
    {!collapsed && <ScrollArea className="sidebar-agent-list">
      {(all ? bots : bots.slice(0, SHOWN)).map(bot => {
        const state = states.get(bot.id) ?? null
        const label = bot.name + (state ? ', ' + LABELS[state] : '')
        return <button key={bot.id} className="session-link sidebar-agent-row" aria-label={label}
          title={bot.name + (isTeam(bot) ? ` · Team of ${bot.members.length + 1}` : '') + ' · ' + (state ? LABELS[state] : 'Continue where you left it')}
          onClick={() => run(openBot(bot))}
          onContextMenu={e => openMenu(e, <>
            <button onClick={() => run(openBot(bot))}>Continue</button>
            <button disabled={!harnessesFor(placeForBot(bot) ?? undefined, [bot], useData.getState()).length} onClick={() => {
              showView('work')
              run(addTerminal(placeForBot(bot)!, bot.agentId, { harnessId: bot.id }))
            }}>New conversation</button>
            <button onClick={() => showView('harnesses')}>All bots</button>
          </>)}>
          <BotFace face={bot.face} size={20} moving={state === 'working'} /><span className="sidebar-agent-name">{bot.name}</span>
          {state && state !== 'idle' && state !== 'starting' && <StateIcon state={state} />}
        </button>
      })}
      {bots.length > SHOWN && <button className="session-link sidebar-agent-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all (${bots.length})`}</button>}
    </ScrollArea>}
  </section>
}
