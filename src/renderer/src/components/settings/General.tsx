import { CommandList } from './CommandList'
import { useState } from 'react'
import { hive } from '../../api'
import { run, useData } from '../../state/data'
import { useUpdate } from '../../state/updates'
import { ask } from '../Dialogs'
import { Field, Row } from './Fields'

function Version() {
  const version = useData((s) => s.system!.appVersion)
  const { phase, version: next, supported } = useUpdate()
  const [looking, setLooking] = useState(false)
  const [looked, setLooked] = useState(false)
  const help = phase !== 'none' ? `Hive ${next} is ready to install, from the title bar.` : looked ? 'This is the latest one.' : undefined
  return (
    <Row label={'Version ' + version} keywords="update" {...(help ? { help } : {})}>
      {supported && (
        <button
          disabled={looking || phase !== 'none'}
          onClick={() => {
            setLooking(true)
            setLooked(false)
            run(hive.updates.check().then(() => setLooked(true)).finally(() => setLooking(false)))
          }}
        >
          {looking ? 'Looking…' : 'Check for updates'}
        </button>
      )}
    </Row>
  )
}

function BrowserData() {
  const [phase, setPhase] = useState<'' | 'clearing' | 'cleared'>('')
  async function clear() {
    if (!(await ask({ title: 'Clear browser data?', message: 'This signs you out of every page you opened in Hive. Open pages load again.', submit: 'Clear data', danger: true }))) return
    setPhase('clearing')
    try {
      await hive.browser.clearData()
      setPhase('cleared')
    } catch (error) {
      setPhase('')
      throw error
    }
  }
  return (
    <Row label="Browser data" keywords="clear cookies cache sign-ins pages" help={phase === 'cleared' ? 'Cleared.' : 'Sign-ins, cookies and what else pages stored in Hive.'}>
      <button disabled={phase === 'clearing'} onClick={() => run(clear())}>{phase === 'clearing' ? 'Clearing…' : 'Clear browser data'}</button>
    </Row>
  )
}

export function General() {
  return (
    <>
      <Field section="general" field="restoreSession" label="Restore session on launch" />
      <Field section="general" field="confirmCloseRunning" label="Confirm closing running terminals" />
      <Field section="general" field="keepAwakeWhileWorking" label="Keep awake while agents work" />
      <Field section="general" field="showIgnoredFiles" label="Show ignored files" />
      <CommandList field="quickCommands" />
      <CommandList field="openIn" />
      <BrowserData />
      <Field section="general" field="checkForUpdates" label="Look for updates" />
      <Version />
    </>
  )
}
