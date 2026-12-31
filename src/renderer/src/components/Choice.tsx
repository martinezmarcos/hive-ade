import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { createContext, useContext, type ReactNode } from 'react'
import { Icon } from './Icons'

export type Option = { value: string; label: string; icon?: ReactNode }

/** The dialog that the choices are in. A list outside of an open dialog is behind it. */
export const ChoiceContainer = createContext<Element | null>(null)

/** One of a list, on UI SDK's select. */
export function Choice({ label, value, options, onChange, disabled, container }: { label: string; value: string; options: Option[]; onChange: (value: string) => void; disabled?: boolean; container?: Element | null }) {
  const around = useContext(ChoiceContainer)
  return (
    <Select
      items={options.map(({ value, label }) => ({ value, label }))}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next)
      }}
    >
      <SelectTrigger className="choice" title={options.find(o => o.value === value)?.label} aria-label={label}>
        {options.find((o) => o.value === value)?.icon}
        <SelectValue />
        <Icon name="down" size={13} />
      </SelectTrigger>
      <SelectContent className="choice-list" sideOffset={4} container={container ?? around}>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.icon}
            <span>{o.label}</span>
            <SelectItemIndicator>
              <Icon name="check" size={13} />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Switch className="toggle" aria-label={label} checked={on} onCheckedChange={(next) => onChange(next)}>
      <SwitchThumb />
    </Switch>
  )
}
