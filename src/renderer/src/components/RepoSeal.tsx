import { repoSeal } from '../state/flow'

export function RepoSeal({ name }: { name: string }) {
  return <svg className="repo-seal" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    {repoSeal(name).map((on, i) => on && <rect key={i} x={i % 4 * 4} y={Math.floor(i / 4) * 4} width="3" height="3" />)}
  </svg>
}
