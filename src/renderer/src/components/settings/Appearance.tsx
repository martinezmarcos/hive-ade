import { useData } from '../../state/data'
import { Field } from './Fields'

/** What the open window was made with. Only this screen changes it. */
let running: string | undefined

export function Appearance({ restart }: { restart: () => void }) {
  const material = useData((s) => s.settings.appearance.material)
  // An opaque window that paints the wallpaper changes at once.
  const live = useData((s) => s.system?.paintsWallpaper ?? false)
  const blursWindows = useData((s) => s.system?.blursWindows ?? false)
  running ??= material
  return (
    <>
      <Field section="appearance" field="theme" label="Theme" options={['system', 'dark', 'light']} />
      <Field
        section="appearance"
        field="material"
        label="Window material"
        options={['glass', 'solid']}
        help={live ? undefined : 'Changes after a restart.'}
      >
        {!live && material !== running && <button onClick={restart}>Restart Hive</button>}
      </Field>
      {blursWindows && material === 'glass' && (
        <Field
          section="appearance"
          field="glassShows"
          label="Glass shows"
          options={['wallpaper', 'windows']}
          names={{ windows: 'Windows behind' }}
          help="Windows behind needs Transparency effects on in Windows. While Hive is not in use, it shows the wallpaper."
        />
      )}
      <Field section="appearance" field="accent" label="Accent color" />
      <Field section="appearance" field="tintHue" label="Tint hue" range={[0, 360, 1, '°']} />
      <Field section="appearance" field="tintSaturation" label="Tint saturation" range={[0, 100, 1]} />
      <Field section="appearance" field="surfaceOpacity" label="Surface opacity" range={[0.15, 1, 0.01, '%']} />
      <Field section="appearance" field="panelOpacity" label="Panel opacity" range={[0, 1, 0.01, '%']} />
      <Field section="appearance" field="blur" label="Popover blur" range={[0, 64, 1, ' px']} />
      <Field section="appearance" field="uiFont" label="Interface font" font />
      <Field section="appearance" field="uiFontSize" label="Interface font size" range={[11, 18, 0.5, ' px']} />
      <Field section="appearance" field="density" label="Row density" options={['compact', 'comfortable']} />
      <Field section="appearance" field="reduceEffects" label="Reduce effects" />
    </>
  )
}
