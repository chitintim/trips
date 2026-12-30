import { useEffect, useRef, useState } from 'react'
import { Input, type InputProps } from './Input'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'

export interface MoneyFieldProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode'> {
  /** The amount as a plain decimal string ("12.5"), or "" when empty. */
  value: string
  /**
   * Called with a plain decimal string ("12.5") whenever what was typed can be read as money in `currency`
   * ("12,50", "1 234.5" and "£12" style input all arrive as "12.5" / "1234.5"), and with the raw text while it cannot yet be read,
   * so the screen's own validation still sees something wrong.
   */
  onValueChange: (value: string) => void
  /** Decides how many decimals are allowed and how a lone "," or "." is read. */
  currency: string
}

/**
 * A money amount in a sheet that keeps its own currency picker: a text field with the decimal keypad,
 * read with the shared money parser so a comma decimal is not silently dropped (the old type="number" boxes refused it
 * or, on some phones, ignored it). Unlike AmountCurrencyInput it has no currency control of its own.
 */
export function MoneyField({ value, onValueChange, currency, onBlur, error, ...rest }: MoneyFieldProps) {
  const [raw, setRaw] = useState(value)
  const [touched, setTouched] = useState(false)
  const emitted = useRef(value)

  // The parent replaced the value (draft restored, sheet reopened): show it. Our own emissions are ignored.
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value
      setRaw(value)
    }
  }, [value])

  const parsed = parseMoneyInput(raw, currency)
  const readError = touched && !parsed.ok && !parsed.empty ? parsed.reason : undefined

  return (
    <Input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={raw}
      error={error ?? readError}
      onChange={(e) => {
        const next = e.target.value
        setRaw(next)
        const p = parseMoneyInput(next, currency)
        const out = next.trim() === '' ? '' : p.ok ? String(p.value) : next
        emitted.current = out
        onValueChange(out)
      }}
      onBlur={(e) => {
        setTouched(true)
        onBlur?.(e)
      }}
    />
  )
}
