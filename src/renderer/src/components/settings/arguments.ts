const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', "'": "'", '\\': '\\' }

export function splitArguments(text: string): string[] {
  const result: string[] = []
  let word = '',
    quote = '',
    started = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (!quote && c === '$' && text[i + 1] === "'") {
      quote = "$'"
      i++
    } else if (c === '\\' && quote !== "'") {
      const next = text[++i]
      if (next === undefined) throw new Error('Complete the trailing escape.')
      if (next === '\n') continue
      if (quote === "$'") word += escapes[next] ?? '\\' + next
      else {
        if (quote && !['"', '\\', '$', '`'].includes(next)) word += '\\'
        word += next
      }
    } else if (quote) {
      if (c === quote.at(-1)) quote = ''
      else word += c
    } else if (c === '"' || c === "'") quote = c
    else if (/\s/.test(c)) {
      if (started) result.push(word)
      word = ''
      started = false
      continue
    } else word += c
    started = true
  }
  if (quote) throw new Error('Close the quoted argument.')
  if (started) result.push(word)
  return result
}

export function formatArguments(args: string[]) {
  return args
    .map((s) => {
      if (/^[\w./:=+-]+$/.test(s)) return s
      // A text input cannot display literal line breaks.
      if (/[\r\n]/.test(s))
        return "$'" + s.replace(/[\\'\r\n]/g, (c) => (c === '\n' ? '\\n' : c === '\r' ? '\\r' : '\\' + c)) + "'"
      return "'" + s.replaceAll("'", "'\\''") + "'"
    })
    .join(' ')
}
