import { hive } from '../../api'
import { run } from '../../state/data'
import { Field, Row } from './Fields'

export function Notifications() {
  return (
    <>
      <Field section="notifications" field="enabled" label="Desktop notifications" />
      <Field section="notifications" field="agentDone" label="Agent finished" />
      <Field section="notifications" field="agentNeedsInput" label="Agent needs input" />
      <Field section="notifications" field="onlyWhenUnfocused" label="Only when Hive is in the background" />
      <Field section="notifications" field="sound" label="Play a sound" />
      <Row label="Test notification">
        <div>
          <button onClick={() => run(hive.system.testNotification())}>Send a test</button>
          <small>Desktop do-not-disturb mode can hide notifications.</small>
        </div>
      </Row>
    </>
  )
}
