import { z } from 'zod'
import { pageUrl, visibleText } from '@shared/browser'
import type { PickedElement } from '@shared/contract'

/** Computed styles that matter when something looks wrong. The size is in `rect`. */
export const STYLE_KEYS = [
  'display', 'position', 'margin', 'padding', 'gap', 'flex-direction', 'align-items', 'justify-content', 'overflow',
  'color', 'background-color', 'border', 'border-radius', 'font-family', 'font-size', 'font-weight', 'line-height'
] as const

/** Cut before it is cleaned, so a huge text costs nothing. */
const text = (max: number) => z.string().catch('').transform((value) => visibleText(value.slice(0, max)))
const some = (max: number) => text(max).transform((value) => value.trim() || null)
const size = z.number().min(0).max(1e7)
const place = z.number().min(-1e7).max(1e7)

/** Everything a page says about itself. It can lie, so it only gets to be short text and plain numbers. */
const readSchema = z.object({
  viewport: z.object({ width: size, height: size }),
  rect: z.object({ x: place, y: place, width: size, height: size }),
  selector: text(500),
  tag: text(60),
  role: some(60),
  name: some(200),
  text: text(300),
  html: text(2_500),
  styles: z.record(z.string(), z.unknown()).catch({}).transform((styles) =>
    Object.fromEntries(STYLE_KEYS.flatMap((key) => {
      const value = Object.hasOwn(styles, key) ? some(200).parse(styles[key]) : null
      return value ? [[key, value]] : []
    }))
  )
})
export const parseRead = (raw: unknown) => readSchema.safeParse(raw).data ?? null

const componentSchema = z.object({
  framework: z.enum(['react', 'vue']),
  names: z.array(z.unknown()).transform((names) => names.slice(0, 6).flatMap((name) => some(80).parse(name) ?? [])).refine((names) => names.length > 0),
  file: some(300)
})
export const parseComponent = (raw: unknown): PickedElement['component'] => componentSchema.safeParse(raw).data ?? null

/** One the window sends back. It was shown to the user, and the same rules leave it as it was. */
const pickedSchema = readSchema.extend({
  id: z.string().regex(/^[0-9a-f]{16}$/),
  url: z.string().refine((url) => pageUrl(url) !== null),
  title: text(300),
  component: componentSchema.nullable().catch(null),
  screenshot: z.string().max(4_096).nullable()
})
export const parsePicked = (raw: unknown): PickedElement | null => pickedSchema.safeParse(raw).data ?? null
export const cleanTitle = (title: string): string => text(300).parse(title)
