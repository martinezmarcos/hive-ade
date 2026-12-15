/** CodeMirror turns every line break into "\n" unless told otherwise, which would rewrite the file. */
export function lineBreakOf(text: string): string | undefined {
  if (!text.includes('\r')) return undefined
  return /(^|[^\r])\n|\r(?!\n)/.test(text) ? '\n' : '\r\n'
}
