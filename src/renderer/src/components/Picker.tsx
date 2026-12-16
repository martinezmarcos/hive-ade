import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Icon, Tool, type SymbolName } from './Icons'
import { ScrollArea } from './ScrollArea'

export type Item = {
  id: string
  label: string
  detail?: string
  icon: ReactNode
  /** Shown on the right, such as a shortcut. */
  note?: string
  group?: string
  disabled?: boolean
  run: () => void
  extra?: { icon: SymbolName; title: string; run: () => void }
}

/** A search box over a list. Arrows move, Enter picks, and typing never leaves the box. */
export function Picker({
  items,
  query,
  onQuery,
  placeholder,
  empty,
  autoFocus = false
}: {
  items: Item[]
  query: string
  onQuery: (text: string) => void
  placeholder: string
  empty: string
  autoFocus?: boolean
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null)
  const [chosen, choose] = useState<string | null>(null)
  const enabled = items.filter((i) => !i.disabled)
  const current = enabled.find((i) => i.id === chosen) ?? enabled[0]
  useEffect(() => {
    if (autoFocus) input.current?.focus()
  }, [autoFocus])
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [current?.id])
  return (
    <div className="picker">
      <label className="picker-input">
        <Icon name="search" size={15} />
        <input
          ref={input}
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded
          aria-controls={id}
          aria-activedescendant={current && id + current.id}
          spellCheck={false}
          onChange={(e) => {
            choose(null)
            onQuery(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const index = enabled.indexOf(current!) + (e.key === 'ArrowDown' ? 1 : -1)
              choose(enabled[(index + enabled.length) % enabled.length]?.id ?? null)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              current?.run()
            }
          }}
        />
      </label>
      <ScrollArea className="picker-list" containerRef={list}>
        <div role="listbox" id={id} className="picker-items">
          <i className="glider" role="presentation" />
          {items.map((item, index) => (
            <div key={item.id} role="presentation">
              {item.group && item.group !== items[index - 1]?.group && (
                <div className="picker-group">{item.group}</div>
              )}
              <div
                id={id + item.id}
                role="option"
                aria-selected={item === current}
                aria-disabled={item.disabled}
                className="picker-item"
                title={item.detail ? item.label + ' · ' + item.detail : item.label}
                onPointerMove={() => {
                  if (!item.disabled && item !== current) choose(item.id)
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!item.disabled) item.run()
                }}
              >
                {item.icon}
                <span className="picker-label">{item.label}</span>
                {item.detail && <small>{item.detail}</small>}
                <span className="spacer" />
                {item.note && <kbd>{item.note}</kbd>}
                {item.extra && (
                  <Tool
                    icon={item.extra.icon}
                    title={item.extra.title}
                    tabIndex={item === current ? 0 : -1}
                    onClick={(e) => {
                      e.stopPropagation()
                      item.extra!.run()
                    }}
                  />
                )}
              </div>
            </div>
          ))}
          {!items.length && <p className="picker-empty">{empty}</p>}
        </div>
      </ScrollArea>
    </div>
  )
}
