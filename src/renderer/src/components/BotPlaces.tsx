import type { Harness } from '@shared/contract'
import { run, useData } from '../state/data'
import { harnessesFor, placeForBot, startBot } from '../state/harnesses'
import { Icon } from './Icons'

/** Starts a conversation with a bot, here or in any other worktree where it may work. */
export function BotPlaces({ bot, disabled = false }: { bot: Harness; disabled?: boolean }) {
  const state = useData()
  const place = placeForBot(bot)
  const fits = (id: string) => !!harnessesFor(id, [bot], state).length
  const others = state.projects.flatMap(p => p.worktrees.filter(w => w.id !== place && fits(w.id)).map(w => ({ ...w, project: p.name, icon: p.isGitRepo ? 'branch' as const : 'folder' as const })))
  return <>
    <button disabled={disabled || !place || !fits(place)} onClick={() => run(startBot(bot, place!))}>New conversation</button>
    {!!others.length && <>
      <hr />
      <div className="harness-menu-heading">New conversation in</div>
      {others.map(w => <button key={w.id} disabled={disabled} title={w.path} onClick={() => run(startBot(bot, w.id))}>
        <Icon name={w.icon} size={14} />{w.name}{w.name !== w.project && <small>{w.project}</small>}
      </button>)}
    </>}
  </>
}
