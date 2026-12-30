import { useId, useState } from 'react'
import { Input, type InputProps } from '../../../components/ui/Input/Input'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { readMoneyBox, type StoredAmount } from '../../../lib/money/moneyBox'
import { MoneyQuestion } from './MoneyQuestion'

export interface MoneyFieldProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode'> {
  /** The box's text, exactly as typed (or the saved number as text). The sheet reads it with `readMoneyBox` when it saves. */
  value: string
  onValueChange: (text: string) => void
  /** Decides how many decimals are allowed and how a lone "," or "." is read. */
  currency: string
  /** What the box showed when the sheet opened: left alone, it is not refused. */
  stored?: StoredAmount
  /** False where the box is too narrow for the two readings: the sheet puts a `MoneyQuestion` below its row. */
  ask?: boolean
  askHeading?: string
}

/**
 * A money amount in a sheet that keeps its own currency picker: a text field with the decimal keypad (never type="number", which drops a comma
 * decimal or reads "1,000" without a word), read with the shared money rules. It holds no number of its own, so a change of currency reads the same
 * text again. Unlike AmountCurrencyInput it has no currency control.
 */
export function MoneyField({ value, onValueChange, currency, stored, ask = true, askHeading, onBlur, error, id, ...rest }: MoneyFieldProps) {
  const [touched, setTouched] = useState(false)
  const own = useId()
  const fieldId = id ?? own
  const { problem } = readMoneyBox(value, currency, stored)
  const parsed = parseMoneyInput(value, currency)
  // A box with two readings has the question, not an error.
  const twoWays = !parsed.ok && !!parsed.ambiguous

  const field = (
    <Input
      {...rest}
      id={fieldId}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      error={error ?? (touched && !twoWays ? (problem ?? undefined) : undefined)}
      onChange={(e) => onValueChange(e.target.value)}
      onBlur={(e) => {
        setTouched(true)
        onBlur?.(e)
      }}
    />
  )
  if (!ask) return field
  return (
    <div className="min-w-0 space-y-2">
      {field}
      <MoneyQuestion
        text={value}
        currency={currency}
        stored={stored}
        heading={askHeading}
        onPick={(text) => {
          // the two readings go away: the focus stays with their box
          document.getElementById(fieldId)?.focus({ preventScroll: true })
          onValueChange(text)
        }}
      />
    </div>
  )
}
