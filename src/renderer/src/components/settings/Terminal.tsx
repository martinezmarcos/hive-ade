import { Field } from './Fields'

export function Terminal() {
  return (
    <>
      <Field section="terminal" field="fontFamily" label="Terminal font" font />
      <Field section="terminal" field="fontSize" label="Font size" range={[8, 32, 0.5, ' px']} />
      <Field section="terminal" field="lineHeight" label="Line height" range={[1, 2, 0.01]} />
      <Field section="terminal" field="theme" label="Terminal theme" options={['hive-dark', 'hive-light']} names={{ 'hive-dark': 'Same as Hive', 'hive-light': 'Always light' }} />
      <Field section="terminal" field="cursorStyle" label="Cursor shape" options={['block', 'bar', 'underline']} />
      <Field section="terminal" field="cursorBlink" label="Blink cursor" />
      <Field section="terminal" field="backgroundOpacity" label="Background opacity" range={[0, 1, 0.01, '%']} />
      <Field section="terminal" field="inactivePaneOpacity" label="Inactive pane opacity" range={[0.3, 1, 0.01, '%']} />
      <Field section="terminal" field="padding" label="Pane padding" range={[0, 32, 1, ' px']} />
      <Field section="terminal" field="scrollback" label="Scrollback lines" range={[500, 100000, 500]} />
      <Field section="terminal" field="shell" label="Shell" help="Leave empty to use your login shell." />
      <Field section="terminal" field="copyOnSelect" label="Copy selection automatically" />
      <Field section="terminal" field="focusFollowsMouse" label="Focus follows mouse" />
      <Field section="terminal" field="gpu" label="GPU rendering" options={['auto', 'on', 'off']} />
    </>
  )
}
