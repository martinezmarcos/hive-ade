import { useState } from 'react'
import { BOT_ANIMALS, BOT_COLORS, BOT_MOODS, BOT_PAPERS, BOT_PIECES, BOT_SHAPES, faceOf, type BotFace as Face } from '@shared/contract'
import { BotFace } from './BotFace'

const SETS = [{ label: 'Animals', shapes: BOT_ANIMALS }, { label: 'Chess', shapes: BOT_PIECES }]
const PAPERS: Record<Face['paper'], string> = { blend: 'Blend of two colors', tones: 'Tones of one color', 'two-sided': 'Color and white' }
const COLOR_NAMES = ['Honey', 'Orange', 'Pink', 'Magenta', 'Violet', 'Blue', 'Sky', 'Teal', 'Green', 'Caramel', 'Brown', 'Slate']
const titleCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const any = <T,>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)]!

/** A shape is enough: it comes with its own color. The finish, the mood and the color are there for who wants more. */
export function FacePicker({ face, onChange }: { face: Face; onChange: (face: Face) => void }) {
  const [parts, setParts] = useState(false)
  const own = faceOf(face.shape).color === face.color
  const option = (label: string, next: Face, chosen: boolean) =>
    <button type="button" key={label} aria-label={label} title={label} aria-pressed={chosen} onClick={() => onChange(next)}><BotFace face={next} size={28} /></button>
  return <fieldset className="face-picker"><legend>Face</legend>
    <div className="face-picker-top">
      <span className="face-preview"><BotFace face={face} size={68} moving /></span>
      <div className="face-parts">
        {SETS.map(({ label, shapes }) => <div key={label}><span>{label}</span>
          <div className="face-row" role="group" aria-label={label}>
            {/* A color the user chose stays when they try another shape. */}
            {shapes.map(shape => option(titleCase(shape), { ...face, shape, color: own ? faceOf(shape).color : face.color }, face.shape === shape))}
          </div>
        </div>)}
        {parts && <>
          <div><span>Finish</span><div className="face-row" role="group" aria-label="Finish">{BOT_PAPERS.map(paper => option(PAPERS[paper], { ...face, paper }, face.paper === paper))}</div></div>
          <div><span>Mood</span><div className="face-row" role="group" aria-label="Mood">{BOT_MOODS.map(mood => option(titleCase(mood), { ...face, mood }, face.mood === mood))}</div></div>
          <div><span>Color</span>
            <div className="face-row" role="group" aria-label="Color">
              {BOT_COLORS.map((color, i) => <button type="button" key={color} className="face-color" aria-label={COLOR_NAMES[i]} title={COLOR_NAMES[i]} aria-pressed={face.color === color} onClick={() => onChange({ ...face, color })}><i style={{ background: color }} /></button>)}
              <input type="color" aria-label="Another color" title="Another color" value={face.color} onChange={e => onChange({ ...face, color: e.target.value })} />
            </div>
          </div>
        </>}
        <div className="face-actions">
          <button type="button" aria-expanded={parts} onClick={() => setParts(!parts)}>{parts ? 'Hide details' : 'Finish, mood and color'}</button>
          <button type="button" onClick={() => onChange({ shape: any(BOT_SHAPES), paper: any(BOT_PAPERS), mood: any(BOT_MOODS), color: any(BOT_COLORS) })}>Surprise me</button>
        </div>
      </div>
    </div>
  </fieldset>
}
