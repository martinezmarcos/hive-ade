import { useState } from 'react'
import { VOICE_LANGUAGE_IDS, VOICE_LANGUAGES } from '@shared/contract'
import { hive } from '../../api'
import { run, settingsWrites, useData } from '../../state/data'
import { megabytes, useVoice } from '../../state/voice'
import { Field, Row } from './Fields'

function Model() {
  const { phase, percent, bytes } = useVoice((s) => s.model)
  const [error, setError] = useState('')
  const download = () => {
    setError('')
    void settingsWrites.flush().then(() => hive.voice.download()).catch((e: Error) => setError(e.message))
  }
  const help = error ? error : phase === 'ready' ? 'What you say is written down on this computer and never leaves it.' : `${megabytes(bytes)} to download for this language. It works without a connection after that.`
  return (
    <Row label="Speech recognition" keywords="voice dictation microphone model download" help={help} warning={!!error}>
      {phase === 'ready' ? (
        <button type="button" onClick={() => run(hive.voice.remove())}>Remove files</button>
      ) : (
        <button type="button" disabled={phase === 'downloading'} onClick={download}>
          {phase === 'downloading' ? `Downloading ${percent ?? 0}%` : 'Download'}
        </button>
      )}
      {phase === 'downloading' && <span className="row-progress" aria-hidden="true" style={{ transform: `scaleX(${(percent ?? 0) / 100})` }} />}
    </Row>
  )
}

export function Voice() {
  const language = useData((s) => s.settings.voice.language)
  return (
    <>
      <Field section="voice" field="language" label="Spoken language" options={VOICE_LANGUAGE_IDS} names={VOICE_LANGUAGES} />
      <Model />
      {language === 'en' && <Field section="voice" field="vocabulary" label="Vocabulary" help="Names and terms it should expect, separated by commas." />}
    </>
  )
}
