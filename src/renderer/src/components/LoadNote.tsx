import type { LoadFailure } from '../state/snapshot'

export function LoadNote({ failure, loading }: { failure?: LoadFailure | null; loading?: string }) {
  return (
    <p className={'panel-note' + (failure ? '' : ' waiting')} role="status">
      {failure ? <>{failure.message} <button onClick={failure.retry}>Retry</button></> : loading}
    </p>
  )
}
