import { CommandList } from './CommandList'
import { Field } from './Fields'

export function General() {
  return (
    <>
      <Field section="general" field="restoreSession" label="Restore session on launch" />
      <Field section="general" field="confirmCloseRunning" label="Confirm closing running terminals" />
      <Field section="general" field="keepAwakeWhileWorking" label="Keep awake while agents work" />
      <Field section="general" field="showIgnoredFiles" label="Show ignored files" />
      <CommandList field="quickCommands" />
      <CommandList field="openIn" />
    </>
  )
}
