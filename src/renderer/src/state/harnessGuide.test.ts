import { describe, expect, it } from 'vitest'
import { HARNESS_PRESETS } from '@shared/contract'
import { findChecks, GOALS, guideDraft, guideSummary, presetOf, suggestedChecks } from './harnessGuide'

const scripts = (all: Record<string, string>) => ({ 'package.json': JSON.stringify({ scripts: all }) })

describe('the harness guide', () => {
  it('starts every goal from a preset that exists', () => {
    for (const goal of GOALS) expect(HARNESS_PRESETS.some(p => p.id === goal.preset), goal.title).toBe(true)
  })

  it('offers what the project can run, with its own package manager', () => {
    expect(findChecks(['package.json'], scripts({ test: 'vitest run', dev: 'vite', lint: 'eslint .' }))).toEqual(['npm run lint', 'npm run test'])
    expect(findChecks(['pnpm-lock.yaml'], scripts({ test: 'vitest run' }))).toEqual(['pnpm run test'])
    expect(findChecks([], { 'Cargo.toml': '[package]', 'go.mod': 'module x', 'pyproject.toml': '[tool.pytest.ini_options]', Makefile: 'build:\n\ntest: build\n\tgo test' })).toEqual(['cargo test', 'go test ./...', 'pytest', 'make test'])
    expect(findChecks([], { 'pyproject.toml': '[project]', Makefile: 'test := 1\n' })).toEqual([])
  })

  it('leaves out scripts that never end or always fail, and a broken file', () => {
    expect(findChecks([], scripts({ test: 'echo "Error: no test specified" && exit 1', check: 'tsc --watch' }))).toEqual([])
    expect(findChecks([], scripts({ test: 'react-scripts test --watchAll=false' }))).toEqual(['npm run test'])
    expect(findChecks([], { 'package.json': '{"scripts":' })).toEqual([])
    expect(findChecks([], { 'package.json': 'null' })).toEqual([])
  })

  it('suggests one command that does it all, and none for a goal that changes no code', () => {
    const found = ['npm run check', 'npm run typecheck', 'npm run test', 'cargo test']
    const [change] = GOALS
    expect(suggestedChecks(found, change!)).toEqual(['npm run check', 'cargo test'])
    expect(suggestedChecks(['npm run lint', 'npm run test'], change!)).toEqual(['npm run lint', 'npm run test'])
    expect(suggestedChecks(found, GOALS.find(g => g.preset === 'deep-review')!)).toEqual([])
  })

  it('makes a draft of its own, and says what will happen', () => {
    const draft = guideDraft(GOALS[0]!, 'p-1', ['npm run check'], ' make e2e \n')
    expect(draft).toMatchObject({ projectId: 'p-1', checks: 'npm run check\nmake e2e' })
    draft.members[0]!.name = 'Other'
    expect(presetOf(GOALS[0]!).members[0]!.name).toBe('Builder')
    expect(guideSummary(guideDraft(GOALS[0]!, null, [], '')).join(' ')).toContain('Builder, Reviewer and Tester')
    expect(guideSummary(draft)[1]).toContain('2 checks')
  })
})
