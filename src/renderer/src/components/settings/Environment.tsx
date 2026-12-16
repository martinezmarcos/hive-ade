import { useEffect, useState } from 'react'
import { Tool } from '../Icons'

function Value({ name, value, save }: { name: string; value: string; save: (s: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <textarea
      aria-label={'Value for ' + name}
      rows={1}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) save(draft)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

export function Environment({
  value,
  save
}: {
  value: Record<string, string>
  save: (next: Record<string, string>) => void
}) {
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className="command-list">
      {Object.entries(value).map(([key, entry]) => (
        <div className="env-entry" key={key}>
          <span title={key}>{key}</span>
          <Value name={key} value={entry} save={(text) => save({ ...value, [key]: text })} />
          <Tool
            icon="trash"
            title={'Remove variable ' + key}
            onClick={() => {
              const next = { ...value }
              delete next[key]
              save(next)
            }}
          />
        </div>
      ))}
      {adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const fields = new FormData(e.currentTarget)
            const key = String(fields.get('name'))
            if (Object.hasOwn(value, key)) {
              setError('This variable already exists.')
              return
            }
            save({ ...value, [key]: String(fields.get('value')) })
            setAdding(false)
            setError('')
          }}
        >
          <input autoFocus name="name" aria-label="Variable name" placeholder="Name" required />
          <input name="value" aria-label="Variable value" placeholder="Value" />
          {error && <small role="alert">{error}</small>}
          <button type="submit">Add</button>
          <button type="button" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <button onClick={() => setAdding(true)}>Add variable</button>
      )}
    </div>
  )
}
