import { settingsWrites, updateUi, useData } from '../../state/data'
import { reducedTransparency, useWallpaper } from '../../state/wallpaper'

const KINDS = [
  { value: 'windows', name: 'Windows behind', about: 'Blurs whatever is behind Hive, and changes with it.' },
  { value: 'wallpaper', name: 'Wallpaper', about: 'Blurs only your wallpaper, so it always looks the same.' }
] as const

/** Shown in Settings until the user closes it. Each choice applies at once, so the window itself is the example. */
export function GlassIntro() {
  const { material, glassShows } = useData((s) => s.settings.appearance)
  const blursWindows = useData((s) => s.system?.blursWindows ?? false)
  const seen = useData((s) => s.ui?.glassIntroSeen ?? false)
  // It changes with the transparency effects of Windows.
  useWallpaper()
  if (!blursWindows || seen || material !== 'glass') return null
  return (
    <section className="glass-intro" aria-labelledby="glass-intro-title">
      <h2 id="glass-intro-title">Choose your glass</h2>
      <p>Hive can blur two things behind it. Try both: the window changes as you pick.</p>
      <div className="glass-kinds" role="group" aria-labelledby="glass-intro-title">
        {KINDS.map(({ value, name, about }) => (
          <button
            key={value}
            aria-pressed={glassShows === value}
            onClick={() => void settingsWrites.update({ appearance: { glassShows: value } })}
          >
            <span className={'glass-sample ' + value} aria-hidden="true"><i /><b /></span>
            <strong>{name}</strong>
            <small>{about}</small>
          </button>
        ))}
      </div>
      {reducedTransparency()?.matches && (
        <p className="setting-warning">Transparency effects are off in Windows, so both show the wallpaper. Turn them on in Windows Settings, Personalization, Colors.</p>
      )}
      <footer>
        <small>You can change it later in Appearance, under Glass shows.</small>
        <button className="primary" onClick={() => updateUi({ glassIntroSeen: true })}>Got it</button>
      </footer>
    </section>
  )
}
