import { showView } from '../../state/view'
import { Field, Row } from './Fields'

export function Accounts() {
  return (
    <>
      <Field
        section="accounts"
        field="onSwitch"
        label="Running sessions on account switch"
        options={['ask', 'restart', 'keep']}
      />
      <Field section="accounts" field="usageInStatusBar" label="Show usage in status bar" />
      <Field section="accounts" field="usageDisplay" label="Usage display" options={['used', 'remaining']} />
      <Field section="accounts" field="usageRefreshMinutes" label="Usage refresh interval" range={[1, 60, 1, ' min']} />
      <Row label="Signed-in accounts">
        <button onClick={() => showView('accounts')}>Manage accounts</button>
      </Row>
    </>
  )
}
