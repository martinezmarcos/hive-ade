import { useLayoutEffect, useRef, useState } from 'react'
import { action, hint } from '../state/actions'
import { report } from '../state/data'
import { useVoice } from '../state/voice'
import { ChoiceContainer } from './Choice'
import { Icon } from './Icons'
import { ScrollArea } from './ScrollArea'
import { Voice } from './settings/Voice'

function dictate() {
  if (action('terminal.dictate')) return
  if (useVoice.getState().model.phase !== 'ready') useVoice.setState({ setup: true })
  else report(new Error('Open a terminal to dictate to it.'))
}

export function DictationButton() {
  const listening = useVoice((s) => s.phase === 'listening')
  return (
    <button
      className="dictation"
      data-listening={listening || undefined}
      aria-label="Dictate to terminal"
      aria-pressed={listening}
      title={hint('terminal.dictate') + (listening ? '\nEscape discards it.' : '')}
      // The terminal keeps the focus, so Enter sends what was written and does not press this again.
      onMouseDown={(e) => e.preventDefault()}
      onClick={dictate}
    >
      <Icon name="microphone" size={14} />
      {listening && <span role="status">Listening</span>}
    </button>
  )
}

export function DictationSetup() {
  return useVoice((s) => s.setup) && <Setup />
}
/** Apart, so it closes while still in the page. Only then does the browser give the focus back. */
function Setup() {
  const ref = useRef<HTMLDialogElement>(null)
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const ready = useVoice((s) => s.model.phase === 'ready')
  useLayoutEffect(() => {
    const box = ref.current!
    box.showModal()
    setDialog(box)
    return () => box.close()
  }, [])
  const close = () => useVoice.setState({ setup: false })
  return (
    <dialog ref={ref} className="voice-dialog" aria-labelledby="voice-dialog-title" onCancel={(e) => { e.preventDefault(); close() }}>
      <ScrollArea>
        <form onSubmit={(e) => e.preventDefault()}>
          <h2 id="voice-dialog-title">Voice dictation</h2>
          <p>Speak, and Hive writes it in the terminal. It never presses Enter, so you read it first.</p>
          <ChoiceContainer value={dialog}>
            <ul className="connections settings-list"><Voice /></ul>
          </ChoiceContainer>
          <footer>
            <button type="button" onClick={close}>Close</button>
            <button type="button" className="primary" disabled={!ready} onClick={() => { close(); dictate() }}>Start dictating</button>
          </footer>
        </form>
      </ScrollArea>
    </dialog>
  )
}
