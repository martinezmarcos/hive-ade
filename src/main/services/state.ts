import { z } from 'zod'
import { AGENT_IDS, HiveError, type PaneNode, type UiState, type WorktreeLayout } from '@shared/contract'

/** Everything Hive remembers apart from settings. */

const id = z.string().min(1).max(200)
const content = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('terminal'), terminalId: id }),
  z.object({ kind: z.literal('file'), path: z.string() }),
  z.object({
    kind: z.literal('diff'),
    path: z.string(),
    source: z.discriminatedUnion('type', [
      z.object({ type: z.literal('unstaged') }),
      z.object({ type: z.literal('staged') }),
      z.object({ type: z.literal('commit'), hash: z.string() }),
      z.object({ type: z.literal('since'), hash: z.string() })
    ])
  }),
  z.object({ kind: z.literal('review') })
])
const pane: z.ZodType<PaneNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('leaf'), id, content }),
    z.object({
      type: z.literal('split'), id, direction: z.enum(['row', 'column']), ratio: z.number().min(0).max(1),
      children: z.tuple([pane, pane])
    })
  ])
)
const tab = z.object({ id, customTitle: z.string().nullable(), pinned: z.boolean(), activePaneId: id, root: pane })
const layoutSchema: z.ZodType<WorktreeLayout> = z.object({
  tabs: z.array(tab).max(500),
  activeTabId: id.nullable(),
  closed: z
    .array(z.object({ tab, terminals: z.array(z.object({ id, agentId: z.enum(AGENT_IDS).nullable(), title: z.string() })) }))
    .max(20)
    .optional()
})

const DEFAULT_UI: UiState = {
  activeWorktreeId: null,
  leftSidebar: { open: true, width: 260 },
  rightSidebar: { open: false, width: 300, view: 'explorer' },
  zoom: 1
}
const width = z.number().min(100).max(2000)
const uiSchema: z.ZodType<UiState> = z.object({
  activeWorktreeId: id.nullable(),
  closedFolders: z.array(z.string().max(100)).max(1000).optional().catch(undefined),
  glassIntroSeen: z.boolean().optional(),
  greeting: z.string().max(100).optional().catch(undefined),
  leftSidebar: z.object({ open: z.boolean(), width, agentsCollapsed: z.boolean().optional(), botsCollapsed: z.boolean().optional() }),
  rightSidebar: z.object({ open: z.boolean(), width, view: z.enum(['explorer', 'search', 'git']) }),
  zoom: z.number().min(0.5).max(3)
})

const setupSchema = z.object({
  command: z.string().max(4000),
  // Always inside the project.
  copy: z.array(z.string().trim().min(1).max(500).refine((path) => !/^([\\/]|[a-z]:)/i.test(path) && !path.split(/[\\/]/).includes('..'))).max(50)
})
const folderName = z.string().trim().min(1).max(100)
const projectSchema = z.object({
  id, name: z.string().min(1), path: z.string().min(1),
  color: z.string().nullable().catch(null), collapsed: z.boolean().catch(false),
  folder: folderName.nullable().optional().catch(null),
  setup: setupSchema.optional().catch(undefined)
})
export type ProjectRecord = z.infer<typeof projectSchema>

const terminalSchema = z.object({
  id, worktreeId: id, cwd: z.string(), agentId: z.enum(AGENT_IDS).nullable(),
  title: z.string(), renamed: z.boolean(), cols: z.number().int(), rows: z.number().int(),
  accountId: id.nullable().catch(null), sessionId: id.nullable().catch(null),
  typed: z.string().max(2000).nullable().catch(null),
  called: z.boolean().optional().catch(undefined),
  harnessId: id.optional().catch(undefined),
  task: z.boolean().optional().catch(undefined)
})
export type TerminalRecord = z.infer<typeof terminalSchema>

/** Drops broken entries one by one, so a single bad record never takes the rest with it. */
const listOf = <T>(schema: z.ZodType<T>) =>
  z.array(z.unknown()).catch([]).transform((items) => items.flatMap((item) => schema.safeParse(item).data ?? []))
const mapOf = <T>(schema: z.ZodType<T>) =>
  z.record(z.string(), z.unknown()).catch({}).transform((map) =>
    Object.fromEntries(
      Object.entries(map).flatMap(([key, value]) => {
        const parsed = schema.safeParse(value)
        return parsed.success ? [[key, parsed.data]] : []
      })
    ) as Record<string, T>
  )

const stateSchema = z.object({
  projects: listOf(projectSchema),
  terminals: listOf(terminalSchema),
  layouts: mapOf(layoutSchema),
  worktreeNames: mapOf(z.string()),
  ui: uiSchema.catch(DEFAULT_UI)
})
export type State = z.infer<typeof stateSchema>

export const parseState = (raw: unknown): State => stateSchema.parse(raw && typeof raw === 'object' ? raw : {})

const closedSchema = listOf(z.object({ terminal: terminalSchema, screen: z.string().nullable().catch(null), folder: z.string().nullable().catch(null) }))
/** Terminals that can be reopened, the last one closed last. Apart from the state, because their screens are large. */
export type ClosedTerminals = z.infer<typeof closedSchema>
export const parseClosed = (raw: unknown): ClosedTerminals => closedSchema.parse(raw)

const talksSchema = mapOf(z.object({ worktreeId: id, sessionId: id, accountId: id.nullable() }))
/** The last conversation of each bot, by its id. */
export type Talks = z.infer<typeof talksSchema>
export const parseTalks = (raw: unknown): Talks => talksSchema.parse(raw)

function check<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HiveError('invalid', `The ${what} is not valid.`)
  return parsed.data
}
export const checkLayout = (value: unknown) => check(layoutSchema, value, 'layout')
export const checkFolder = (value: unknown) => check(folderName, value, 'name of the folder')
export const checkSetup = (value: unknown) => check(setupSchema, value, 'setup of the worktrees')
export const checkUi = (value: unknown) => check(uiSchema, value, 'window state')
