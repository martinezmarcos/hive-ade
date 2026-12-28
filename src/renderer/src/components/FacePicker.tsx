import { useState } from 'react'
import { BOT_ANIMALS, BOT_COLORS, BOT_FACES, BOT_MOODS, type BotFace as Face } from '@shared/contract'
import { BotFace } from './BotFace'

const PARTS = [
  { key: 'animal', label: 'Animal', options: BOT_ANIMALS }, { key: 'mood', label: 'Mood', options: BOT_MOODS }
] as const
const COLOR_NAMES = ['Honey', 'Orange', 'Pink', 'Magenta', 'Violet', 'Blue', 'Sky', 'Teal', 'Green', 'Caramel', 'Brown', 'Slate']
const titleCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const same = (a: Face, b: Face) => a.animal === b.animal && a.mood === b.mood && a.color === b.color
const any = <T,>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)]!

/** A ready one with one click, and every part of it for who wants more. */
export function FacePicker({ face, onChange }: { face: Face; onChange: (face: Face) => void }) {
  const [parts, setParts] = useState(false)
  return <fieldset className="face-picker"><legend>Face</legend>
    <div className="face-picker-top">
      <span className="face-preview"><BotFace face={face} size={64} /></span>
      <div>
        <div className="face-row" role="group" aria-label="Ready faces">
          {BOT_FACES.map(f => <button type="button" key={f.animal} aria-label={titleCase(f.animal)} title={titleCase(f.animal)} aria-pressed={same(f, face)} onClick={() => onChange(f)}><BotFace face={f} size={28} /></button>)}
        </div>
        <div className="face-actions">
          <button type="button" aria-expanded={parts} onClick={() => setParts(!parts)}>{parts ? 'Hide parts' : 'Customize'}</button>
          <button type="button" onClick={() => onChange({ animal: any(BOT_ANIMALS), mood: any(BOT_MOODS), color: any(BOT_COLORS) })}>Surprise me</button>
        </div>
      </div>
    </div>
    {parts && <div className="face-parts">
      {PARTS.map(({ key, label, options }) => <div key={key}><span>{label}</span>
        <div className="face-row" role="group" aria-label={label}>
          {options.map(option => <button type="button" key={option} aria-label={titleCase(option)} title={titleCase(option)} aria-pressed={face[key] === option} onClick={() => onChange({ ...face, [key]: option })}><BotFace face={{ ...face, [key]: option }} size={28} /></button>)}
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
