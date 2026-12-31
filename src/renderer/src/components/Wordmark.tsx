/** "hive" in one line weight. The v does not stop: its stroke becomes the bar of the e. */
export function Wordmark({ height = 20 }: { height?: number }) {
  return (
    <svg
      className="wordmark"
      role="img"
      aria-label="hive"
      height={height}
      width={(height * 38.4) / 22}
      viewBox="1.5 1 38.4 22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 3v17M3 14.5a4.5 4.5 0 0 1 9 0V20M17 9.8V20" />
      <path className="wordmark-line" pathLength="1" d="M21.5 9.8 25.9 20C28 16.2 33 14.9 38.4 14.9A5.1 5.1 0 1 0 37 18.4" />
      <path strokeWidth="2.4" d="M17 4.7h.01" />
    </svg>
  )
}
