import type { PointerEvent } from 'react'
export function Divider({
  vertical = true,
  label,
  value,
  min,
  max,
  change,
  measure
}: {
  vertical?: boolean
  label: string
  value: number
  min: number
  max: number
  change: (n: number) => void
  measure: (event: PointerEvent<HTMLInputElement>) => number
}) {
  function drag(e: PointerEvent<HTMLInputElement>) {
    change(Math.max(min, Math.min(max, measure(e))))
  }
  return (
    <input
      className={'divider ' + (vertical ? 'vertical' : 'horizontal')}
      type="range"
      min={min}
      max={max}
      step={(max - min) / 100}
      value={value}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      onChange={(e) => change(Number(e.target.value))}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag(e)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e)
      }}
    />
  )
}
