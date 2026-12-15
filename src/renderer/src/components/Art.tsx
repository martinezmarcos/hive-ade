import type { ReactNode } from 'react'

/** A screen with a halftone sculpture on its right. Only the dots are drawn, so the glass stays visible. */
export function Stage({ art, children }: { art: 'head' | 'horse' | 'helmet'; children: ReactNode }) {
  return (
    <div className="stage">
      <div className={'art ' + art} aria-hidden="true" />
      {children}
    </div>
  )
}
