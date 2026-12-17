import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { DEFAULT_SETTINGS, type FontFamily, type Settings } from '@shared/contract'
import { settingsWrites, useData } from '../../state/data'
import { Choice, Toggle } from '../Choice'
import { Tool } from '../Icons'

export const Search = createContext('')
export const Fonts = createContext<FontFamily[]>([])
export const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export function Row({
  label,
  help,
  keywords = '',
  warning = false,
  reset,
  children
}: {
  label: string
  help?: string
  keywords?: string
  warning?: boolean
  reset?: () => void
  children: ReactNode
}) {
  const query = useContext(Search)
  if (!query.split(/\s+/).every((word) => (label + ' ' + keywords + ' ' + (help ?? '')).toLowerCase().includes(word)))
    return null
  return (
    <li className="setting-row">
      <div className="setting-label">
        <span>{label}</span>
        {help && <small className={warning ? 'setting-warning' : undefined}>{help}</small>}
      </div>
      <div className="field-row setting-control">
        {/* First, so the control stays still under the pointer when this appears. */}
        {reset && <Tool icon="undo" title={'Reset ' + label} onClick={reset} />}
        {children}
      </div>
    </li>
  )
}

export function TextField({
  label,
  value,
  save,
  list,
  limit,
  font,
  placeholder
}: {
  label: string
  value: string
  save: (s: string) => void
  list?: string
  limit?: number
  font?: boolean
  placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState('')
  useEffect(() => {
    setDraft(value)
    setError('')
  }, [value])
  return (
    <>
      <input
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        list={list}
        maxLength={limit}
        style={font ? { fontFamily: draft } : undefined}
        onChange={(e) => {
          setDraft(e.target.value)
          setError('')
        }}
        onBlur={() => {
          if (draft === value) return
          try {
            save(draft)
          } catch (e) {
            setError((e as Error).message)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
        }}
      />
      {error && (
        <small className="form-error" role="alert">
          {error}
        </small>
      )}
    </>
  )
}

function RangeField({
  label,
  value,
  initial,
  range: [min, max, step, unit],
  hue,
  preview,
  save
}: {
  label: string
  value: number
  initial: number
  range: [number, number, number, string?]
  hue: boolean
  preview: (value: number) => void
  save: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const scale = unit === '%' ? 100 : 1
  const display = unit === '%' ? Math.round(value * scale) : value
  const position = (v: number) => ((v - min) / (max - min)) * 100 + '%'
  return (
    <div className="setting-range">
      <div
        className="setting-slider"
        data-hue={hue || undefined}
        style={{ '--fill': position(value), '--default': position(initial) } as CSSProperties}
      >
        <span className="setting-track" aria-hidden="true" />
        <input
          aria-label={label}
          aria-valuetext={unit ? display + unit : undefined}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => preview(e.currentTarget.valueAsNumber)}
          onPointerUp={() => void settingsWrites.flush()}
          onBlur={() => void settingsWrites.flush()}
        />
      </div>
      <div className="setting-range-value">
        <input
          aria-label={label + ' value' + (unit === '%' ? ' in percent' : unit ? ' (' + unit.trim() + ')' : '')}
          type="number"
          min={min * scale}
          max={max * scale}
          step={step * scale}
          value={draft ?? display}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={(e) => {
            const typed = e.currentTarget.valueAsNumber
            if (draft !== null && Number.isFinite(typed)) {
              const bounded = Math.min(max, Math.max(min, typed / scale))
              const next = Number((min + Math.round((bounded - min) / step) * step).toFixed(12))
              if (next !== value) save(next)
            }
            setDraft(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
          }}
        />
        {unit && <span aria-hidden="true">{unit.trim()}</span>}
      </div>
    </div>
  )
}

export function Field<S extends keyof Settings>({
  section,
  field,
  label,
  help,
  options,
  names = {},
  range,
  font,
  children
}: {
  section: S
  field: keyof Settings[S] & string
  label: string
  help?: string
  options?: readonly string[]
  /** Labels for options whose stored value does not say what they do. */
  names?: Record<string, string>
  range?: [number, number, number, string?]
  font?: boolean
  children?: ReactNode
}) {
  const value = useData((s) => s.settings[section][field])
  const initial = DEFAULT_SETTINGS[section][field]
  const fonts = useContext(Fonts)
  const save = (next: unknown, slider?: string) => void settingsWrites.update({ [section]: { [field]: next } }, slider)
  const id = section + '-' + field
  return (
    <Row
      label={label}
      help={help}
      keywords={section + ' ' + field}
      reset={value !== initial ? () => save(initial) : undefined}
    >
      {options ? (
        <Choice
          label={label}
          value={String(value)}
          options={options.map((v) => ({ value: v, label: names[v] ?? titleCase(v.replaceAll('-', ' ')) }))}
          onChange={save}
        />
      ) : range ? (
        <RangeField
          label={label}
          value={Number(value)}
          initial={Number(initial)}
          range={range}
          hue={id === 'appearance-tintHue'}
          preview={(next) => save(next, id)}
          save={save}
        />
      ) : typeof value === 'boolean' ? (
        <Toggle label={label} on={value} onChange={save} />
      ) : field === 'accent' ? (
        <input type="color" aria-label={label} value={String(value)} onChange={(e) => save(e.target.value)} />
      ) : (
        <>
          <TextField
            label={label}
            value={String(value)}
            save={save}
            limit={4096}
            list={font ? id : undefined}
            font={font}
          />
          {font && (
            <datalist id={id}>
              {fonts.map((f) => (
                <option key={f.name} value={f.name} />
              ))}
            </datalist>
          )}
        </>
      )}
      {children}
    </Row>
  )
}
