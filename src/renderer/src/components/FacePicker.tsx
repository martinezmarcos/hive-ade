import { BOT_COLORS, BOT_PIECES, faceOf, type BotFace as Face } from '@shared/contract'
import { BotFace } from './BotFace'

const COLOR_NAMES = ['Honey', 'Orange', 'Coral', 'Pink', 'Purple', 'Violet', 'Blue', 'Sky', 'Teal', 'Green', 'Brown', 'Slate']
const titleCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** A piece is enough: it comes with its own color. */
export function FacePicker({ face, onChange }: { face: Face; onChange: (face: Face) => void }) {
  // A color the user chose stays when they try another piece.
  const own = faceOf(face.piece).color === face.color
  return <fieldset className="face-picker"><legend>Face</legend>
    <div className="face-picker-top">
      <span className="face-preview"><BotFace face={face} size={64} moving /></span>
      <div className="face-parts">
        <div><span>Piece</span><div className="face-row" role="group" aria-label="Piece">
          {BOT_PIECES.map(piece => {
            const next = own ? faceOf(piece) : faceOf(piece, face.color)
            return <button type="button" key={piece} aria-label={titleCase(piece)} title={titleCase(piece)} aria-pressed={face.piece === piece} onClick={() => onChange(next)}><BotFace face={next} size={26} /></button>
          })}
        </div></div>
        <div><span>Color</span><div className="face-row" role="group" aria-label="Color">
          {BOT_COLORS.map((color, i) => <button type="button" key={color} className="face-color" aria-label={COLOR_NAMES[i]} title={COLOR_NAMES[i]} aria-pressed={face.color === color} onClick={() => onChange({ ...face, color })}><i style={{ background: color }} /></button>)}
          <input type="color" aria-label="Another color" title="Another color" value={face.color} onChange={e => onChange({ ...face, color: e.target.value })} />
        </div></div>
      </div>
    </div>
  </fieldset>
}
