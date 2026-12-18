import { useContext } from 'react'
import { hive } from '../../api'
import { run } from '../../state/data'
import { Field, Row, Search } from './Fields'
import { useOpenBot } from '../../state/openbot'
import { showsOpenBot } from '../../state/openbotRules'

export function Notifications() {
  const query = useContext(Search)
  const matches = query.split(/\s+/).every(word => 'openbot agents and routines openbot can show its own too.'.includes(word))
  const { state } = useOpenBot(matches)
  return (
    <>
      <Field section="notifications" field="enabled" label="Desktop notifications" />
      <Field section="notifications" field="agentDone" label="Agent finished" />
      <Field section="notifications" field="agentNeedsInput" label="Agent needs input" />
      {matches && showsOpenBot(state) && <Field section="notifications" field="openbot" label="OpenBot agents and routines" help="OpenBot can show its own too." />}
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
