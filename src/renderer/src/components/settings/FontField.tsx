import {
  Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem,
  ComboboxItemIndicator, ComboboxList, ComboboxTrigger, createComboboxController
} from '@ui-sdk/react/combobox'
import { useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react'
import { fontChoice, fontPopupBounds, matchingFonts } from '../../state/fontChoice'
import { Icon } from '../Icons'

export function FontField({ label, value, fonts, save }: { label: string; value: string; fonts: readonly string[]; save: (font: string) => void }) {
  const [draft, setDraft] = useState(value)
  const draftRef = useRef(value)
  const updateDraft = (next: string) => { draftRef.current = next; setDraft(next) }
  const [showAll, setShowAll] = useState(true)
  const [error, setError] = useState('')
  const [controller] = useState(() => createComboboxController<string>())
  const committed = useRef(value)
  const input = useRef<HTMLInputElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null)
  const [bounds, setBounds] = useState<ReturnType<typeof fontPopupBounds>>()
  useLayoutEffect(() => {
    if (!anchor) return
    const pane = anchor.closest('.view-scroll') ?? anchor.closest('.settings')
    if (!pane) return
    const measure = () => {
      const next = fontPopupBounds(anchor.getBoundingClientRect(), pane.getBoundingClientRect(), anchor.currentCSSZoom || 1)
      setBounds(previous => previous && Object.keys(next).every(key => previous[key as keyof typeof next] === next[key as keyof typeof next]) ? previous : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(anchor)
    observer.observe(pane)
    pane.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      pane.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [anchor])
  const items = useMemo(() => matchingFonts(fonts, draft, showAll).map(font => ({ value: font, label: font })), [fonts, draft, showAll])

  useEffect(() => {
    committed.current = value
    updateDraft(value)
    setError('')
  }, [value])

  function commit(reason: 'enter' | 'blur' | 'escape', highlighted: string | null = null) {
    const choice = fontChoice(draftRef.current, highlighted, committed.current, fonts, reason)
    updateDraft(choice.draft)
    setError('')
    const next = choice.save
    if (next === null) return
    try {
      save(next)
      committed.current = next
      setError('')
    } catch (reason) {
      setError((reason as Error).message)
    }
  }

  return <div className="font-control">
    <Combobox<string>
      controller={controller}
      items={items}
      filter={false}
      value={value}
      query={draft}
      onQueryChange={(next, details) => {
        if (details.reason === 'item-press') {
          updateDraft(next)
          return
        }
        if (details.reason !== 'input-change') return
        updateDraft(next)
        setShowAll(false)
        setError('')
        controller.highlight(null)
      }}
      onOpenChange={(open, details) => {
        if (open && details.reason !== 'input-change') setShowAll(true)
        if (!open && details.reason === 'escape-key') commit('escape')
      }}
      onOpenChangeComplete={open => {
        if (open && showAll) popup.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
      }}
      onValueChange={(next, details) => {
        if (details.reason === 'item-press' && next !== null) commit('enter', next)
      }}
    >
      <div ref={setAnchor} className="font-field" onKeyDownCapture={event => {
        if (event.nativeEvent.isComposing || event.target !== input.current) return
        if (event.key === 'Escape' && controller.isOpen()) {
          event.preventDefault()
          event.stopPropagation()
          commit('escape')
          controller.close({ reason: 'escape-key' })
          return
        }
        if (event.key !== 'Enter') return
        if (controller.isOpen() && controller.getHighlighted() !== null) return
        event.preventDefault()
        event.stopPropagation()
        commit('enter')
        controller.close()
        input.current?.blur()
      }}>
        <ComboboxInput ref={input} aria-label={label} maxLength={4096} style={{ fontFamily: JSON.stringify(draft) + ', var(--ui-font)' }}
          onBlur={event => {
            if (event.relatedTarget && (event.currentTarget.parentElement?.contains(event.relatedTarget) || popup.current?.contains(event.relatedTarget))) return
            commit('blur')
          }}/>
        <ComboboxTrigger className="font-trigger" aria-label={'Show ' + label.toLowerCase() + ' options'}><Icon name="down" size={13}/></ComboboxTrigger>
      </div>
      <ComboboxContent ref={popup} className="choice-list font-list" anchor={anchor} align="end" side={bounds?.side ?? 'bottom'} sideOffset={4}
        style={bounds ? { minWidth: bounds.width, maxWidth: bounds.maxWidth, maxHeight: bounds.maxHeight } : undefined}>
        <ComboboxList>
          {items.map(item => <ComboboxItem key={item.value} value={item.value} label={item.label}>
            <span style={{ fontFamily: JSON.stringify(item.label) + ', var(--ui-font)' }}>{item.label}</span>
            <ComboboxItemIndicator><Icon name="check" size={13}/></ComboboxItemIndicator>
          </ComboboxItem>)}
        </ComboboxList>
        <ComboboxEmpty className="font-empty">No matching fonts. You can enter a font name.</ComboboxEmpty>
      </ComboboxContent>
    </Combobox>
    {error && <small className="form-error" role="alert">{error}</small>}
  </div>
}
