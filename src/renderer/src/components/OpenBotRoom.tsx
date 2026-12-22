import { useRef, useState } from 'react'
import type { OpenBotAgent, OpenBotChannel, OpenBotChat, OpenBotState, OpenBotThread } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { threadLabels } from '../state/openbotChat'
import { OpenBotHistory } from './OpenBotHistory'
import { OpenBotFace } from './OpenBotFace'
import { StateIcon } from './FlowActivity'

export function OpenBotRoom({ room, state, now, chooseBot }: { room: OpenBotChannel | OpenBotThread; state: OpenBotState; now: number; chooseBot: (agent: OpenBotAgent) => void }) {
  const [chat, setChat] = useState<OpenBotChat | null>(null)
  const footer = useRef<HTMLElement>(null)
  const channel = 'members' in room
  const owner = channel ? undefined : state.agents.find(a => a.id === room.agentId)
  return <section className="flow-tile flow-main openbot-chat">
    <header className="openbot-chat-head"><div>
      <h2 className="flow-focus-target" tabIndex={-1}>{channel ? room.name : room.title}</h2>
      {channel ? <><p>{room.about}</p><div className="openbot-members">{[...new Set([...(room.leadId ? [room.leadId] : []), ...room.members])].map(id => {
        const agent = state.agents.find(a => a.id === id)
        return <span key={id} role="img" aria-label={(agent?.name ?? id) + (id === room.leadId ? ' (lead)' : '')} title={(agent?.name ?? id) + (id === room.leadId ? ' (lead)' : '')}><OpenBotFace avatar={agent?.avatar}/></span>
      })}</div></> : <><div className="openbot-chat-meta">{owner && <button className="flow-button" onClick={() => chooseBot(owner)}><OpenBotFace avatar={owner.avatar}/>{owner.name}</button>}<span className={'flow-tone ' + room.state}><StateIcon state={room.state}/> {threadLabels[room.state]}</span></div>{room.error && <p className="form-error">{room.error}</p>}</>}
    </div></header>
    <OpenBotHistory kind={channel ? 'channel' : 'thread'} id={room.id} version={room.chatVersion} state={state} now={now} working={!channel && room.state === 'working'} chat={chat} setChat={setChat} footer={footer}/>
    <footer ref={footer} className="openbot-chat-footer openbot-read-only"><p>Read only. Write in OpenBot.</p><button className="flow-button" onClick={() => run(hive.openbot.open())}>{state.status === 'closed' ? 'Open OpenBot' : 'Show OpenBot'}</button></footer>
  </section>
}
