import { readFile, writeFile } from 'node:fs/promises'
import { BUILT_IN_PRICES } from './built-in-prices'

/** Per token: input, output, cache read, cache write, cache write kept for an hour. */
export type Price = [number, number, number | null, number | null, number | null]
export type Table = Record<string, Price>

const SOURCE = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'
const EVERY_MS = 24 * 60 * 60_000
const OURS = /^(claude-|gpt-|codex-|o\d)/

/** Keeps the models agents use, from LiteLLM's list of every provider's. */
export function pickPrices(raw: unknown): Table {
  const table: Table = {}
  if (!raw || typeof raw !== 'object') return table
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
  for (const [name, value] of Object.entries(raw as Record<string, Record<string, unknown>>)) {
    if (!OURS.test(name) || name.includes('/') || !value || typeof value !== 'object') continue
    const input = num(value.input_cost_per_token)
    if (input === null) continue
    table[name] = [input, num(value.output_cost_per_token) ?? 0, num(value.cache_read_input_token_cost), num(value.cache_creation_input_token_cost), num(value.cache_creation_input_token_cost_above_1hr)]
  }
  return table
}

/** Logs name models in ways the price list does not: with a date, a context marker or a point release it has yet to add. */
export function findPrice(table: Table, model: string): Price | null {
  const base = model.toLowerCase().replace(/\[.*$/, '').trim()
  const tries = [base, base.replace(/-\d{8}$/, ''), base.replace(/^(gpt-\d+)\.\d+/, '$1'), base.replace(/-\d{8}$/, '').replace(/^(gpt-\d+)\.\d+/, '$1')]
  for (const name of tries) if (table[name]) return table[name]
  // The longest known name it starts with, at a word boundary.
  let best: string | null = null
  for (const name of Object.keys(table))
    if (tries.some((t) => t.startsWith(name + '-')) && (!best || name.length > best.length)) best = name
  return best ? table[best]! : null
}

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number }

export const costOf = ([input, output, read, write, write1h]: Price, t: Tokens): number =>
  t.input * input + t.output * output + t.cacheRead * (read ?? input) +
  (t.cacheWrite - t.cacheWrite1h) * (write ?? input) + t.cacheWrite1h * (write1h ?? write ?? input)

/** The built-in list, then a newer one fetched once a day and kept in `file`. */
export class Prices {
  table: Table = { ...BUILT_IN_PRICES }
  private fetchedAt = 0

  constructor(
    private readonly file: string,
    private readonly fetchJson: (url: string) => Promise<unknown> = async (url) => {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(`prices: HTTP ${response.status}`)
      return response.json()
    }
  ) {}

  async load(): Promise<void> {
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8')) as { fetchedAt?: number; table?: unknown }
      this.table = { ...BUILT_IN_PRICES, ...pickPricesFromSaved(saved.table) }
      this.fetchedAt = typeof saved.fetchedAt === 'number' ? saved.fetchedAt : 0
    } catch {
      // None saved yet, or unreadable: the built-in list will do until the next fetch.
    }
  }

  /** True when the list changed. Offline is not an error: the last list stays. */
  async update(now = Date.now()): Promise<boolean> {
    if (now - this.fetchedAt < EVERY_MS) return false
    this.fetchedAt = now
    try {
      const table = pickPrices(await this.fetchJson(SOURCE))
      if (Object.keys(table).length < 5) return false
      this.table = { ...BUILT_IN_PRICES, ...table }
      await writeFile(this.file, JSON.stringify({ fetchedAt: now, table }), { mode: 0o600 })
      return true
    } catch (error) {
      console.warn('[hive] could not fetch model prices', error)
      return false
    }
  }
}

function pickPricesFromSaved(raw: unknown): Table {
  const table: Table = {}
  if (!raw || typeof raw !== 'object') return table
  for (const [name, value] of Object.entries(raw as Record<string, unknown>))
    if (Array.isArray(value) && value.length === 5 && typeof value[0] === 'number') table[name] = value as Price
  return table
}
