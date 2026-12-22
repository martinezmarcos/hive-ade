import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HiveError, type OpenBotModel, type OpenBotRequest } from '@shared/contract'
import { list, record, s } from '../activity/steps'

const TIMEOUT_MS = 5_000
/** OpenBot takes 32 KiB with everything around the text. */
const MAX_TEXT = 30_000

const ROUTINE = { 404: 'That routine is gone from OpenBot.', 409: 'OpenBot cannot run or change this routine now.' }

/** Only OpenBot knows why, so its own words are shown. */
const OWN = Symbol('own')

const strings = (value: unknown): string[] => list(value).map(s).filter(Boolean)

function readRequests(raw: unknown): OpenBotRequest[] {
  const pending = record(raw)
  const questions = list(pending.prompts).map(record).map((prompt): OpenBotRequest => {
    const id = s(prompt.requestId)
    const asked = list(prompt.questions).map(record).map((question) => ({
      id: s(question.id), title: s(question.header), text: s(question.question), detail: s(question.detail) || null, multiple: question.multiSelect === true,
      options: Array.isArray(question.options)
        ? question.options.map(record).map((option) => ({ label: s(option.label), description: s(option.description) })).filter((option) => option.label)
        : null
    }))
    // Anything that cannot be shown whole is not answered here.
    return prompt.requiresOpenBot === true || !asked.length || asked.some((q) => !q.id || !q.text) ? { kind: 'elsewhere', id } : { kind: 'question', id, questions: asked }
  })
  const approvals = list(pending.approvals).map(record).map((approval): OpenBotRequest => {
    const id = s(approval.requestId)
    const about = (['command', 'file-change', 'permissions'] as const).find((kind) => kind === approval.kind)
    if (!about) return { kind: 'elsewhere', id }
    const asked = record(approval.permissions)
    const files = record(asked.fileSystem)
    const shown = {
      kind: 'approval' as const, id, about, command: s(approval.command) || null, cwd: s(approval.cwd) || null, reason: s(approval.reason) || null,
      folder: s(approval.grantRoot) || null, read: strings(files.read), write: strings(files.write), network: asked.network === true
    }
    const empty = !shown.command && !shown.reason && !shown.folder && !shown.read.length && !shown.write.length && !shown.network
    return empty ? { kind: 'elsewhere', id } : shown
  })
  const takeovers = list(pending.browserTakeovers).map(record).map((one): OpenBotRequest => ({ kind: 'elsewhere', id: s(one.requestId) }))
  return [...questions, ...approvals, ...takeovers].filter((request) => request.id)
}

/**
 * The official way into a running OpenBot, for the agents the user turned "Local scripts" on for.
 * The address and the token change with each start, so they are read for each request.
 */
export class LocalScripts {
  constructor(private readonly folder: string) {}

  /** Empty when OpenBot is closed or no agent has it on. */
  async agents(): Promise<Set<string>> {
    const found = await this.call('GET', '/v1/agents').catch(() => null)
    return new Set(list(found).map((agent) => s(record(agent).id)).filter(Boolean))
  }

  async pending(agentId: string): Promise<OpenBotRequest[]> {
    return readRequests(await this.call('GET', `/v1/agents/${encodeURIComponent(agentId)}/pending`))
  }

  async answer(agentId: string, requestId: string, answers: Record<string, string[]>): Promise<void> {
    await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/prompts/${encodeURIComponent(requestId)}/answer`, { answers })
  }

  async decide(agentId: string, requestId: string, decision: 'accept' | 'decline'): Promise<void> {
    await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/approvals/${encodeURIComponent(requestId)}/respond`, { decision })
  }

  /** The id of its delivery. The id of the message is of no use: the chat has another for it. */
  async send(agentId: string, text: string, key: string): Promise<string | null> {
    if (Buffer.byteLength(JSON.stringify(text)) > MAX_TEXT) throw new HiveError('invalid', 'That message is too long for OpenBot.')
    const receipt = record(await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/messages`, { text, clientMessageId: key }))
    return s(record(list(receipt.deliveries)[0]).id) || null
  }

  async setModel(agentId: string, { provider, model, effort }: OpenBotModel & { effort: string | null }): Promise<void> {
    await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/settings`, { provider, model, ...(effort ? { reasoningEffort: effort } : {}) }, { 400: 'OpenBot does not know that model or effort.', 409: OWN })
  }

  async newChat(agentId: string): Promise<void> {
    await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/context/clear`, {}, { 409: 'Wait until it ends what it does and what is in its queue.' })
  }

  async runRoutine(agentId: string, routineId: string): Promise<void> {
    await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/routines/${encodeURIComponent(routineId)}/run`, {}, ROUTINE)
  }

  async setRoutineActive(agentId: string, routineId: string, active: boolean): Promise<void> {
    await this.call('POST', `/v1/agents/${encodeURIComponent(agentId)}/routines/${encodeURIComponent(routineId)}`, { active }, ROUTINE)
  }

  private async call(method: 'GET' | 'POST', path: string, body?: object, refused: Partial<Record<number, string | typeof OWN>> = {}): Promise<unknown> {
    const read = (name: string) => readFile(join(this.folder, 'automation', name), 'utf8').then((text) => text.trim(), () => '')
    const [url, token] = await Promise.all([read('url'), read('token')])
    // The token opens every agent, so it goes to this computer and nowhere else.
    if (!token || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(url)) throw new HiveError('not-found', 'OpenBot is closed, or Local scripts is off for this agent.')
    const response = await fetch(url + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {})
    }).catch(() => {
      throw new HiveError('network', 'OpenBot did not answer.')
    })
    if (response.ok) return response.json().catch(() => null)
    const said = refused[response.status]
    if (said === OWN) {
      const reason = s(record(await response.json().catch(() => null)).error).trim().slice(0, 600)
      throw new HiveError('conflict', reason || 'OpenBot refused it.')
    }
    void response.body?.cancel()
    if (said) throw new HiveError(response.status === 409 ? 'conflict' : response.status === 400 ? 'invalid' : 'not-found', said)
    if (response.status === 409) throw new HiveError('conflict', 'That is no longer pending in OpenBot, or the agent cannot take it now.')
    if (response.status === 429) throw new HiveError('conflict', 'This agent reached its limit of messages for the hour. It can be raised in OpenBot.')
    if (response.status === 403) throw new HiveError('invalid', 'Local scripts is off for this agent in OpenBot, or this can only be done in its window.')
    if (response.status === 404 || response.status === 401) throw new HiveError('not-found', 'Local scripts is off for this agent in OpenBot.')
    throw new HiveError('internal', `OpenBot refused it (${response.status}).`)
  }
}
