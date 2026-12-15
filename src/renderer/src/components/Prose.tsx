import type { ReactNode } from 'react'
import { hive } from '../api'
import { run } from '../state/data'

const INLINE = /(`[^`\n]+`)|\*\*([^*\n]+)\*\*|!?\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+)/g

/** The few marks people use in issues, built as elements. Nothing in the text can become markup or load an image. */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(INLINE)) {
    out.push(text.slice(at, m.index))
    const [whole, code, bold, label, target, bare] = m
    const url = target ?? bare
    out.push(
      code ? <code key={m.index}>{code.slice(1, -1)}</code>
      : bold ? <strong key={m.index}>{bold}</strong>
      : <button type="button" key={m.index} className="link" title={url} onClick={() => run(hive.system.openExternal(url!))}>{label || url}</button>
    )
    at = m.index + whole.length
  }
  out.push(text.slice(at))
  return out.filter((part) => part !== '')
}

export function Prose({ text }: { text: string }) {
  const parts = text.replace(/<!--[\s\S]*?-->/g, '').trim().split(/^```[^\n]*\n([\s\S]*?)(?:^```[ \t]*$|$(?![\s\S]))/m)
  return (
    <div className="prose">
      {parts.map((part, i) =>
        i % 2 ? (
          <pre key={i}>{part}</pre>
        ) : (
          part.split('\n').map((line, j) => {
            const heading = /^#{1,6}\s+(.*)/.exec(line)
            const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)/.exec(line)
            if (heading) return <h3 key={`${i}-${j}`}>{inline(heading[1]!)}</h3>
            if (item)
              return (
                <p key={`${i}-${j}`} className="prose-item" style={{ marginLeft: Math.min(item[1]!.length, 8) * 6 }}>
                  <span>{item[2] ? (item[2] === ' ' ? '☐' : '☑') : '•'}</span>
                  <span>{inline(item[3]!)}</span>
                </p>
              )
            return line.trim() ? <p key={`${i}-${j}`}>{inline(line.replace(/^>\s?/, ''))}</p> : <br key={`${i}-${j}`} />
          })
        )
      )}
    </div>
  )
}
