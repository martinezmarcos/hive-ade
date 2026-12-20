import type { ReviewComment } from './contract'

/** Where the quoted lines are now: the place they had, or else the closest one. Null when they are gone. */
export function locateComment(comment: Pick<ReviewComment, 'quote' | 'startLine'>, text: string): { startLine: number; endLine: number } | null {
  const lines = text.split(/\r?\n/)
  const quote = comment.quote.split(/\r?\n/)
  let nearest = -1
  for (let i = 0; i <= lines.length - quote.length; i++) {
    if (!quote.every((line, j) => lines[i + j] === line)) continue
    if (nearest < 0 || Math.abs(i + 1 - comment.startLine) < Math.abs(nearest + 1 - comment.startLine)) nearest = i
  }
  return nearest < 0 ? null : { startLine: nearest + 1, endLine: nearest + quote.length }
}
