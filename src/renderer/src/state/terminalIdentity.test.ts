import { expect, it } from 'vitest'
import type { AgentInfo, TerminalInfo } from '@shared/contract'
import { terminalIdentity } from './terminalIdentity'

const agents: Pick<AgentInfo, 'id' | 'name'>[] = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' }
]
const shell: TerminalInfo = {
  id: 't', worktreeId: 'w', title: 'Shell', cwd: '/', cols: 80, rows: 24,
  exitCode: null, agent: null, shellAgent: null, shellAccountId: null
}

it('shows and removes a detected agent identity as a shell agent starts and ends', () => {
  expect(terminalIdentity(shell, agents)).toEqual({ agent: undefined, name: 'Shell', title: 'Shell' })
  const running = { ...shell, shellAgent: 'claude' as const }
  expect(terminalIdentity(running, agents)).toEqual({ agent: 'claude', name: 'Claude Code', title: 'Claude Code' })
  expect(running.agent).toBeNull()
  expect(terminalIdentity({ ...running, shellAgent: null }, agents)).toEqual(terminalIdentity(shell, agents))
})

it('prefers a managed agent and preserves the terminal title', () => {
  const managed: TerminalInfo = {
    ...shell, title: 'Fix tests', shellAgent: 'claude',
    agent: { id: 'codex', state: 'working', since: 0, accountId: null }
  }
  expect(terminalIdentity(managed, agents)).toEqual({ agent: 'codex', name: 'Codex', title: 'Fix tests' })
  expect(terminalIdentity({ ...shell, title: 'zsh', shellAgent: 'codex' }, agents).title).toBe('zsh')
})

it('retains an agent identifier without catalog data and handles an unavailable terminal', () => {
  expect(terminalIdentity({ ...shell, shellAgent: 'opencode' }, [])).toEqual({ agent: 'opencode', name: 'opencode', title: 'opencode' })
  expect(terminalIdentity(undefined, agents)).toEqual({ agent: undefined, name: 'Shell', title: undefined })
})

it('uses the harness name for a managed agent while retaining its agent identity and conversation title', () => {
  const managed: TerminalInfo = {
    ...shell, title: 'Review checkout', agent: { id: 'claude', state: 'working', since: 0, accountId: null },
    harness: { id: 'qa', name: 'QA Analyst' }
  }
  expect(terminalIdentity(managed, agents)).toEqual({ agent: 'claude', name: 'QA Analyst', title: 'Review checkout' })
  expect(terminalIdentity({ ...managed, title: 'Claude Code' }, agents).title).toBe('QA Analyst')
})
