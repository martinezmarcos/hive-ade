import { ScrollArea } from './ScrollArea'
import { useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
type Field = { name: string; label: string; value?: string; type?: string; optional?: boolean }
type Options = { title: string; message?: string; fields?: Field[]; submit: string; danger?: boolean; /** A second way to say yes. It answers with `choice: 'other'`. */ other?: string }
type Values = Record<string, string>
type Request = Options & { finish: (values: Values | null) => void }
const useRequest = create<{ request: Request | null }>(() => ({ request: null }))
export function ask(options: Options) {
  return new Promise<Values | null>((resolve) => {
    useRequest.getState().request?.finish(null)
    useRequest.setState({
      request: {
        ...options,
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
  return request && <Dialog request={request} />
}
/** Apart from `Dialogs`, so it closes while still in the page. Only then does the browser give the focus back. */
function Dialog({ request }: { request: Request }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector('input')?.select()
    return () => dialog.close()
  }, [request])
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={() => request.finish(null)}>
      <ScrollArea>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            request.finish(Object.fromEntries(new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter)) as Values)
          }}
        >
          <h2 id="dialog-title">{request.title}</h2>
          {request.message && <p>{request.message}</p>}
          {request.fields?.map((f) => (
            <label key={f.name}>
              {f.label}
              <input name={f.name} type={f.type ?? 'text'} required={!f.optional} defaultValue={f.value} />
            </label>
          ))}
          <footer>
            <button type="button" autoFocus={request.danger} onClick={() => request.finish(null)}>
              Cancel
            </button>
            {request.other && (
              <button name="choice" value="other" className="primary">
                {request.other}
              </button>
            )}
            <button className={request.danger ? 'danger' : 'primary'}>{request.submit}</button>
          </footer>
        </form>
      </ScrollArea>
    </dialog>
  )
}
