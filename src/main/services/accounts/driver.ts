import type { AccountUsage, SignInState, UsageWindow } from '@shared/contract'
import type { Env } from '../shell-env'

/** A CLI ready to run with one login. */
export type Tool = { file: string; env: Env; cwd: string }
/** `workspace` tells apart two logins of one email, such as a personal plan and a team. */
export type Identity = { email: string | null; plan: string | null; workspace?: string | null }
export type Reading = { status: AccountUsage['status']; windows: UsageWindow[]; message: string | null }
export type SignIn = { done: Promise<void>; cancel: () => void }

/** What Hive asks of a provider's own CLI. Tokens stay with the CLI: nothing here reads them. */
export type Driver = {
  /** The variable that moves the CLI to another login folder. */
  folderVariable: string
  /** The login folder without that variable, under the user's home. */
  home: string
  /** Makes an empty folder ready for a login, sharing the user's own configuration. */
  prepare(folder: string, env: Env): void
  /** Lets agents of this login and of the CLI's own find and message each other. Also for logins made before this existed. */
  connect?(folder: string, env: Env): void
  /** Null when signed out. */
  identity(tool: Tool): Promise<Identity | null>
  usage(tool: Tool): Promise<Reading>
  signIn(tool: Tool, on: (state: SignInState) => void, open: (url: string) => void): SignIn
  signOut(tool: Tool): Promise<void>
}

export const planName = (plan: unknown): string | null =>
  typeof plan === 'string' && plan && plan !== 'unknown' ? plan.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : null
