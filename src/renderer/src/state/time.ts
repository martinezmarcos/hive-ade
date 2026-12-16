export function ago(at: number) {
  const minutes = Math.floor((Date.now() - at) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h'
  if (minutes < 43_200) return Math.floor(minutes / 1440) + 'd'
  return new Date(at).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
}
