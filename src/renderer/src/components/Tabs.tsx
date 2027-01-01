import { checksLabel } from '../state/harnessRules'
import { HarnessStatus } from './HarnessStatus'
import { WorkerMark } from './BotFace'
import { StateMark } from './StateMark'
import { HarnessMenu } from './HarnessMenu'
import { ScrollArea } from './ScrollArea'
import { useEffect, useRef } from 'react'
import { action, confirmClose, hint } from '../state/actions'
import { accountChoices } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { openBrowser, useBrowser } from '../state/browser'
import { pageLabel, shownAddress } from '../state/browserRules'
import { run, useData } from '../state/data'
import { docKey, useDocs } from '../state/docs'
import { activate, addTerminal, editTab, keepTab, setLayout, useLayouts } from '../state/layout'
import { leaves, reorder } from '../state/tree'
import { terminalIdentity } from '../state/terminalIdentity'
import { AgentMark } from './AgentMark'
import { baseName, FileMark } from './FileMark'
import { useGlide } from './glide'
import { Icon, Tool } from './Icons'
import { Menu } from './Menu'
import { Command, PaneCommands } from './Pane'

export function Tabs({ worktree }: { worktree: string }) {
  const { terminals, agents, settings } = useData()
  const accounts = useAccounts((s) => s.accounts)
  const layout = useLayouts((s) => s.byId[worktree])
  const preview = useLayouts((s) => s.preview[worktree])
  const canReopen = useLayouts((s) => !!s.closed[worktree]?.length)
  const docs = useDocs()
  const pages = useBrowser((s) => s.pages)
  const list = useRef<HTMLDivElement>(null)
  const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  useGlide(list, worktree)
  useEffect(() => {
    const chosen = list.current?.querySelector('.tab-item.chosen')
    if (!chosen) return
    // A new one grows when its name arrives. Later on the user may have scrolled away from it.
    const observer = new ResizeObserver(() => chosen.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    observer.observe(chosen)
    const timer = setTimeout(() => observer.disconnect(), 1000)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [worktree, tab?.id])
  if (!layout) return null
  return (
    <div className="tabs" ref={list}>
      <ScrollArea horizontal fades className="tab-scroll" role="tablist" label="Worktree tabs">
        <i className="glider" />
        {layout.tabs.map((item, index) => {
          const content = leaves(item.root).find((p) => p.id === item.activePaneId)?.content
          const term =
            content?.kind === 'terminal' ? terminals.find((t) => t.id === content.terminalId) : undefined
          const identity = terminalIdentity(term, agents)
          const title =
            item.customTitle ?? identity.title ?? (content?.kind === 'review' ? 'Review' : content?.kind === 'browser' ? pageLabel(content.url, pages[content.pageId]?.title) : content && 'path' in content ? baseName(content.path) : 'Pane')
          const chosen = item.id === tab?.id
          const state = term?.exitCode != null ? 'exited' : term?.agent?.state
          const unsaved = leaves(item.root).some((p) => p.content.kind === 'file' && docs[docKey(worktree, p.content.path)]?.dirty)
          const tooltip = [
            content && 'path' in content ? content.path : title,
            content?.kind === 'browser' ? shownAddress(content.url) : '',
            term?.harness ? agents.find(a => a.id === identity.agent)?.name ?? '' : '',
            unsaved ? 'Unsaved' : '',
            checksLabel(term?.checks) ?? state?.replace('needs-input', 'needs input'),
            item.pinned ? 'Pinned' : '',
            index < 9 ? hint('tab.select', index + 1) : ''
          ]
            .filter(Boolean)
            .join(' · ')
          const close = () => run(confirmClose(false, item.id))
          return (
            <div
              key={item.id}
              data-glide={item.id}
              className={'tab-item ' + (chosen ? 'chosen ' : '') + (item.id === preview ? 'preview ' : '') + (unsaved ? 'dirty' : '')}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/hive-tab', item.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                setLayout(worktree, {
                  ...layout,
                  tabs: reorder(layout.tabs, e.dataTransfer.getData('application/hive-tab'), item.id)
                })
              }}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  close()
                }
              }}
            >
              <button
                role="tab"
                aria-selected={chosen}
                aria-description={checksLabel(term?.checks) ?? state?.replace('needs-input', 'needs input')}
                className="tab"
                title={tooltip}
                onClick={() => activate(worktree, item.id)}
                onDoubleClick={() => {
                  activate(worktree, item.id)
                  if (item.id === preview) return keepTab(worktree, item.id)
                  action('tab.rename')
                }}
              >
                {content?.kind === 'review' ? <Icon name="review" /> : content?.kind === 'browser' ? <Icon name="globe" /> : content && 'path' in content ? (
                  <FileMark path={content.path} />
                ) : (
                  <WorkerMark botId={term?.harness?.id} agent={identity.agent} moving={state === 'working'} />
                )}
                <span>{title}</span>
                <HarnessStatus checks={term?.checks} compact />
                <StateMark state={state} checks={term?.checks} />
                {content?.kind === 'diff' && <small>diff</small>}
                {unsaved && <i className="unsaved" />}
                {item.pinned && <Icon name="pin" size={11} />}
              </button>
              <Tool
                className="tab-close"
                icon="close"
                title={'Close ' + title + ' · ' + hint('tab.close')}
                onClick={close}
              />
            </div>
          )
        })}
      </ScrollArea>
      <div className="new-session" data-glide="new">
        <Tool icon="add" title={hint('tab.newTerminal')} onClick={() => action('tab.newTerminal')} />
        <Menu title="Choose session type" icon="down">
          {settings.general.quickCommands.map((q, i) => <button key={i} onClick={() => run(addTerminal(worktree, null, { command: q.command }))}><Icon name="shell" />{q.name}</button>)}
          {agents.flatMap((a) => {
            const choices = accountChoices(accounts, a.id)
            return (choices.length ? choices : [undefined]).map((account) => (
            <button
              key={a.id + (account?.id ?? '')}
              disabled={!settings.agents[a.id].enabled || !a.binaryPath}
              title={
                a.binaryPath && a.id === settings.agents.default && (!account || account.active)
                  ? hint('tab.newAgent')
                  : (a.binaryPath ?? a.installHint)
              }
              onClick={() => run(addTerminal(worktree, a.id, account ? { accountId: account.id } : {}))}
            >
              <AgentMark agent={a.id} />
              {a.name}
              {!a.binaryPath ? ' (unavailable)' : ''}
              {account && <small>{account.label}</small>}
            </button>
            ))
          })}
          <button title={hint('browser.open')} onClick={() => run(openBrowser(worktree, { fresh: true }))}><Icon name="globe" />Browser</button>
          <HarnessMenu worktree={worktree} />
        </Menu>
      </div>
      <span data-glide="menu">
      <Menu title="Tab actions">
        {tab && (
          <>
            <Command id="tab.rename" label="Rename tab" />
            <button onClick={() => editTab(worktree, tab.id, (t) => ({ ...t, pinned: !t.pinned }))}>
              {tab.pinned ? 'Unpin' : 'Pin'} tab
            </button>
            {[-1, 1].map((step) => {
              const neighbor = layout.tabs[layout.tabs.indexOf(tab) + step]
              return (
                <button
                  key={step}
                  disabled={!neighbor || neighbor.pinned !== tab.pinned}
                  onClick={() =>
                    setLayout(worktree, { ...layout, tabs: reorder(layout.tabs, tab.id, neighbor!.id) })
                  }
                >
                  Move {step < 0 ? 'left' : 'right'}
                </button>
              )
            })}
            <Command id="tab.close" label="Close tab" />
          </>
        )}
        <button disabled={!canReopen} title={hint('tab.reopen')} onClick={() => action('tab.reopen')}>
          Reopen closed tab
        </button>
        {tab?.root.type === 'leaf' && tab.root.content.kind === 'terminal' && (
          <>
            <hr />
            <PaneCommands />
          </>
        )}
      </Menu>
      </span>
    </div>
  )
}
