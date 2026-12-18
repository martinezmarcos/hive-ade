import { useUpdate } from '../state/updates'

/** Only there when there is a new version. One press downloads it, installs it and opens Hive again. */
export function UpdateButton({ update }: { update: () => void }) {
  const { phase, version, percent } = useUpdate()
  if (phase === 'none') return null
  const label = { available: 'Update', downloading: `Updating ${percent ?? 0}%`, ready: 'Restart to update', installing: 'Installing…' }[phase]
  return (
    <button
      className="update"
      aria-busy={phase === 'downloading' || phase === 'installing'}
      disabled={phase === 'downloading' || phase === 'installing'}
      title={`Hive ${version}. It opens again by itself, and what you have open stays.`}
      onClick={update}
    >
      {label}
    </button>
  )
}
