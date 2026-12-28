import { useState } from 'react'
import { BOT_BODIES, BOT_COLORS, BOT_EYES, BOT_FACES, BOT_TOPS, type BotFace as Face } from '@shared/contract'
import { BotFace } from './BotFace'

const PARTS = [
  { key: 'body', label: 'Shape', options: BOT_BODIES }, { key: 'eyes', label: 'Eyes', options: BOT_EYES }, { key: 'top', label: 'On top', options: BOT_TOPS }
] as const
const COLOR_NAMES = ['Honey', 'Coral', 'Pink', 'Violet', 'Indigo', 'Sky', 'Teal', 'Green', 'Sand', 'Slate']
const same = (a: Face, b: Face) => a.body === b.body && a.eyes === b.eyes && a.top === b.top && a.color === b.color
const any = <T,>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)]!

/** A ready one with one click, and every part of it for who wants more. */
export function FacePicker({ face, onChange }: { face: Face; onChange: (face: Face) => void }) {
  const [parts, setParts] = useState(false)
  return <fieldset className="face-picker"><legend>Face</legend>
    <div className="face-picker-top">
      <span className="face-preview"><BotFace face={face} size={64} /></span>
      <div>
        <div className="face-row" role="group" aria-label="Ready faces">
          {BOT_FACES.map((f, i) => <button type="button" key={i} aria-label={`Face ${i + 1}`} aria-pressed={same(f, face)} onClick={() => onChange(f)}><BotFace face={f} size={26} /></button>)}
        </div>
        <div className="face-actions">
          <button type="button" aria-expanded={parts} onClick={() => setParts(!parts)}>{parts ? 'Hide parts' : 'Customize'}</button>
          <button type="button" onClick={() => onChange({ body: any(BOT_BODIES), eyes: any(BOT_EYES), top: any(BOT_TOPS), color: any(BOT_COLORS) })}>Surprise me</button>
        </div>
      </div>
    </div>
    {parts && <div className="face-parts">
      {PARTS.map(({ key, label, options }) => <div key={key}><span>{label}</span>
        <div className="face-row" role="group" aria-label={label}>
          {options.map(option => <button type="button" key={option} aria-label={option} title={option} aria-pressed={face[key] === option} onClick={() => onChange({ ...face, [key]: option })}><BotFace face={{ ...face, [key]: option }} size={26} /></button>)}
        </div>
      </div>)}
      <div><span>Color</span>
        <div className="face-row" role="group" aria-label="Color">
          {BOT_COLORS.map((color, i) => <button type="button" key={color} className="face-color" aria-label={COLOR_NAMES[i]} title={COLOR_NAMES[i]} aria-pressed={face.color === color} onClick={() => onChange({ ...face, color })}><i style={{ background: color }} /></button>)}
          <input type="color" aria-label="Another color" title="Another color" value={face.color} onChange={e => onChange({ ...face, color: e.target.value })} />
        </div>
      </div>
    </div>}
  </fieldset>
}
