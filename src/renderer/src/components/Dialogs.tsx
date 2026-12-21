import { ScrollArea } from './ScrollArea'
import { useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
type Field = { name: string; label: string; value?: string; type?: string; optional?: boolean; multiline?: boolean; placeholder?: string }
type Options = {
  title: string; message?: string; fields?: Field[]; submit: string; danger?: boolean
  /** A second way to say yes. It answers with `choice: 'other'`. */
  other?: string
  /** Opens a related dialog, retaining the current form values. */
  messageAction?: string
  onSubmit?: (values: Values) => Promise<void>
  pendingLabel?: string
}
type Values = Record<string, string>
type Request = Options & { id: number; finish: (values: Values | null) => void }
const useRequest = create<{ request: Request | null }>(() => ({ request: null }))
let nextId = 0
export function ask(options: Options) {
  return new Promise<Values | null>((resolve) => {
    useRequest.getState().request?.finish(null)
    useRequest.setState({
      request: {
        ...options,
        id: ++nextId,
        finish: (values) => {
          useRequest.setState({ request: null })
          resolve(values)
        }
      }
    })
  })
}
export function Dialogs() {
  const request = useRequest((s) => s.request)
  return request && <Dialog key={request.id} request={request} />
}
/** Apart from `Dialogs`, so it closes while still in the page. Only then does the browser give the focus back. */
function Dialog({ request }: { request: Request }) {
  const ref = useRef<HTMLDialogElement>(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const field = dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    if (field && !request.danger) {
      field.focus()
      field.select()
    }
    return () => dialog.close()
  }, [request])
  useLayoutEffect(() => {
    if (error) ref.current?.querySelector<HTMLElement>('input, textarea, button.primary')?.focus()
  }, [error])
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(e) => {
      e.preventDefault()
      if (!pending.current) request.finish(null)
    }}>
      <ScrollArea>
        <form
          aria-busy={busy}
          onSubmit={async (e) => {
            e.preventDefault()
            if (pending.current) return
            const values = Object.fromEntries(new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter)) as Values
            if (!request.onSubmit) {
              request.finish(values)
              return
            }
            pending.current = true
            setBusy(true)
            setError('')
            try {
              await request.onSubmit(values)
              request.finish(values)
            } catch (error) {
              setError(error instanceof Error ? error.message : String(error))
              pending.current = false
              setBusy(false)
            }
          }}
        >
          <h2 id="dialog-title">{request.title}</h2>
          {request.message && <p>{request.message}</p>}
          {request.messageAction && (
            <button
              type="button"
              className="dialog-message-action"
              disabled={busy}
              onClick={e => {
                if (pending.current) return
                const values = Object.fromEntries(new FormData(e.currentTarget.form!)) as Values
                request.finish({ ...values, choice: 'messageAction' })
              }}
            >
              {request.messageAction}
            </button>
          )}
          {request.fields?.map((f) => (
            <label key={f.name}>
              {f.label}
              {f.multiline ? (
                <textarea name={f.name} rows={4} required={!f.optional} defaultValue={f.value} placeholder={f.placeholder} readOnly={busy} />
              ) : (
                <input name={f.name} type={f.type ?? 'text'} required={!f.optional} defaultValue={f.value} placeholder={f.placeholder} readOnly={busy} />
              )}
            </label>
          ))}
          {error && <p className="dialog-error" role="alert">{error}</p>}
          <footer>
            <button type="button" disabled={busy} autoFocus={request.danger} onClick={() => request.finish(null)}>
              Cancel
            </button>
            {request.other && (
              <button name="choice" value="other" className="primary" disabled={busy}>
                {request.other}
              </button>
            )}
            <button disabled={busy} className={request.danger ? 'danger' : 'primary'}>
              {busy ? request.pendingLabel ?? 'Saving…' : request.submit}
            </button>
          </footer>
        </form>
      </ScrollArea>
    </dialog>
  )
}
