import type { ReactNode } from 'react'
import { FileMark } from './FileMark'

export function PathLine({ path, children }: { path: string; children?: ReactNode }) {
  return (
    <div className="file-bar">
      <FileMark path={path} size={13} />
      <span className="file-path" title={path}>
        <bdi>{path}</bdi>
      </span>
      <span className="spacer" />
      {children}
    </div>
  )
}

export const size = (bytes: number) =>
  bytes < 1e6 ? Math.max(1, Math.round(bytes / 1000)) + ' kB' : (bytes / 1e6).toFixed(1) + ' MB'
