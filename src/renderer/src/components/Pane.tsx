import { useEffect, useRef, useState } from 'react'
import type { ActionId, PaneNode, Tab } from '@shared/contract'
import { action, hint } from '../state/actions'
import { useData } from '../state/data'
import { activate, editTab } from '../state/layout'
import { transform, type Leaf } from '../state/tree'
import { mountTerminal, screens } from '../terminal/session'
import { Icon, Tool } from './Icons'
import { Menu } from './Menu'
import { Divider } from './Divider'

export function Command({ id, label }: { id: ActionId; label: string }) {
  return (
    <button title={hint(id)} onClick={() => action(id)}>
      {label}
    </button>
  )
}
function Screen({
  id,
  focused,
  light,
  onSize
}: {
  id: string
  focused: boolean
  light: boolean
  onSize: (v: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const session = useRef<ReturnType<typeof mountTerminal> | null>(null)
  const settings = useData((s) => s.settings)
  useEffect(() => {
    const mounted = mountTerminal(id, host.current!, onSize)
    session.current = mounted
    return () => {
      mounted.dispose()
      session.current = null
    }
  }, [id, onSize])
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const configure = () => session.current?.configure(settings, light)
    configure()
    motion.addEventListener('change', configure)
    return () => motion.removeEventListener('change', configure)
  }, [settings, light, id])
  useEffect(() => {
    if (focused && !document.querySelector('dialog[open]')) screens.get(id)?.focus()
  }, [focused, id])
  return <div ref={host} className="terminal-host" aria-label="Terminal input and output" />
}
type Props = { worktree: string; tab: Tab; light: boolean }
function Pane({ node, worktree, tab, light }: { node: Leaf } & Props) {
  const { terminals, agents, settings } = useData()
  const [size, setSize] = useState('')
  const content = node.content
  const term = content.kind === 'terminal' ? terminals.find((t) => t.id === content.terminalId) : undefined
  const focused = tab.activePaneId === node.id
  const focus = () => {
    if (!focused) activate(worktree, tab.id, node.id)
  }
  if (!term) return <div className="empty">This pane is unavailable.</div>
  const name = agents.find((a) => a.id === term.agent?.id)?.name ?? 'Shell'
  const state = term.exitCode !== null ? 'exited' : (term.agent?.state ?? 'shell')
  return (
    <section
      className={'pane ' + (focused ? 'focused' : '')}
      aria-label={term.title}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      onMouseEnter={() => {
        if (settings.terminal.focusFollowsMouse) focus()
      }}
    >
      <div className="pane-heading">
        <Icon name={term.agent ? 'agent' : 'shell'} />
        <strong title={name}>{name}</strong>
        <span className="spacer" />
        <Tool
          icon="expand"
          title={hint('terminal.expandPane')}
          onClick={() => {
            focus()
            action('terminal.expandPane')
          }}
        />
        <Menu title={'Pane actions for ' + term.title}>
          <Command id="terminal.splitRight" label="Split right" />
          <Command id="terminal.splitDown" label="Split down" />
          <Command id="terminal.equalizePanes" label="Equalize panes" />
          <hr />
          <Command id="terminal.copy" label="Copy selection" />
          <Command id="terminal.paste" label="Paste" />
          <Command id="terminal.search" label="Find in terminal" />
          <Command id="terminal.selectAll" label="Select all" />
          <Command id="terminal.clear" label="Clear scrollback" />
          <hr />
          <Command id="terminal.closePane" label="Close pane" />
        </Menu>
      </div>
      <Screen id={term.id} focused={focused} light={light} onSize={setSize} />
      <div className="pane-foot">
        <i className={'dot ' + state} />
        <span>
          {term.exitCode !== null
            ? 'Exited · ' + term.exitCode
            : term.agent
              ? state.replace('needs-input', 'Needs input').replace(/^./, (c) => c.toUpperCase())
              : 'Shell'}
        </span>
        <span className="spacer" />
        <span>{size || term.cols + ' × ' + term.rows}</span>
      </div>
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
          `minmax(0,${node.ratio}fr) 5px minmax(0,${1 - node.ratio}fr)`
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
