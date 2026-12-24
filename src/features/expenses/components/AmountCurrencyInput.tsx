import { useState, useRef, useEffect, useId } from 'react'
import { Button, Chip, Icon, Input } from '../../../components/ui'
import { FREQUENT_CURRENCIES, currencySymbol, formatMoney } from '../lib/formatMoney'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { searchCurrencies } from '../lib/currencyList'
import { groupedAmount, saysItself } from './groupedAmount'
import { WhichAmount } from '../editor/WhichAmount'

export interface AmountCurrencyInputProps {
  amount: string
  onAmountChange: (value: string) => void
  currency: string
  onCurrencyChange: (value: string) => void
  label?: string
  disabled?: boolean
  error?: string
  /** Fires on the amount field losing focus -- callers use this to flip a local "touched" flag so validation errors only appear after the user has actually interacted with the field, not on first render (audit finding #10). */
  onBlur?: () => void
  /** The id of the amount field, so a button can point at it. */
  id?: string
  /** The amount is the sheet's headline: title size. */
  large?: boolean
  autoFocus?: boolean
  /** The id of the two readings under the box, which describe it while they are open. */
  askId?: string
  /** Another question about this amount is open and comes first. */
  noAsk?: boolean
}

/**
 * The shared money field: amount + currency. Frequent currencies are pinned as
 * quick-select chips, any ISO 4217 code is searchable via a small popover.
 * The amount is a plain text input (not `type=number`) so partial typing and
 * comma decimals are not fought by the browser. Once the field is left, plain
 * digits get thousands separators (the value stays as typed). What was typed is
 * read with `parseMoneyInput` and shown back under the field ("= £12.50") when
 * that says something the field does not, or a plain message when it cannot be
 * read ("GBP has 2 decimal places").
 */
export function AmountCurrencyInput({
  amount,
  onAmountChange,
  currency,
  onCurrencyChange,
  label = 'Amount',
  disabled,
  error,
  onBlur,
  id,
  large,
  autoFocus,
  askId,
  noAsk,
}: AmountCurrencyInputProps) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [left, setLeft] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!pickerOpen) return
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [pickerOpen])

  const results = searchCurrencies(query)
  const parsed = parseMoneyInput(amount, currency)
  const twoWays = !parsed.ok && !!parsed.ambiguous
  const own = useId()
  const asks = askId ?? own
  const readError = !parsed.ok && !parsed.empty && !twoWays ? parsed.reason : undefined
  const currencyButton = useRef<HTMLButtonElement>(null)
  const pick = (code: string) => {
    // The list closes over the choice that had the focus: back to the button that opened it.
    currencyButton.current?.focus()
    onCurrencyChange(code)
    setPickerOpen(false)
    setQuery('')
  }

  return (
    <div ref={containerRef} className="relative">
      {/* Where large text leaves the box too narrow for its figure, the currency goes under it. */}
      <div className="@container">
      <div className="flex items-start gap-2 @max-[15rem]:flex-col @max-[15rem]:items-stretch">
        <div className="min-w-0 flex-1 @max-[15rem]:flex-none">
          <Input
            id={id}
            label={label}
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            autoFocus={autoFocus}
            value={left ? groupedAmount(amount, currency) : amount}
            onChange={(e) => onAmountChange(e.target.value)}
            onFocus={() => setLeft(false)}
            onBlur={() => {
              setLeft(true)
              onBlur?.()
            }}
            placeholder="0.00"
            disabled={disabled}
            error={twoWays ? undefined : (error ?? readError)}
            {...((twoWays && !noAsk) || askId ? { 'aria-describedby': asks } : {})}
            helperText={parsed.ok && !saysItself(amount, currency) ? `= ${formatMoney(parsed.value, currency)}` : undefined}
            leftAddon={<span className="font-medium">{currencySymbol(currency)}</span>}
            className={large ? '!h-14 !text-title tabular-nums' : ''}
          />
        </div>
        {/* 26px: the label's line and its gap, so the button sits level with the field. */}
        <Button
          ref={currencyButton}
          variant="secondary"
          size="sm"
          onClick={() => setPickerOpen((o) => !o)}
          disabled={disabled}
          aria-expanded={pickerOpen}
          aria-label={`Currency: ${currency}`}
          rightIcon={<Icon name="down" size={20} />}
          className={`mt-[26px] shrink-0 @max-[15rem]:mt-0 @max-[15rem]:self-end ${large ? '!h-14' : ''}`}
        >
          {currency}
        </Button>
      </div>
      </div>

      {twoWays && !noAsk && (
        <div className="mt-2">
          <WhichAmount id={asks} same text={amount} held={undefined} currency={currency} disabled={disabled} onPick={(c) => onAmountChange(parsed.choices[c.key === 'thousands' ? 0 : 1].text)} />
        </div>
      )}

      {pickerOpen && (
        <div className="mt-2 rounded-card border border-[var(--border-default)] bg-[var(--surface-raised)] p-2">
          <input
            autoFocus
            type="text"
            aria-label="Search currency"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search currency"
            className="w-full min-h-12 px-3 mb-2 rounded-control border border-[var(--border-control)] bg-[var(--surface-raised)] text-body focus-visible:outline-2 focus-visible:outline-[var(--action)]"
          />

          {!query && (
            <div className="flex flex-wrap gap-2 mb-2 pb-2 border-b border-[var(--border-subtle)]">
              {FREQUENT_CURRENCIES.map((code) => (
                <Chip key={code} selected={code === currency} onClick={() => pick(code)}>
                  {code}
                </Chip>
              ))}
            </div>
          )}

          <div className="max-h-56 overflow-y-auto">
            {results.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => pick(c.code)}
                className={`w-full min-h-11 flex items-center justify-between gap-3 px-3 py-2 rounded-control text-body text-left ${
                  c.code === currency ? 'bg-[var(--action-soft)]' : 'hover:bg-[var(--surface-sunken)]'
                }`}
              >
                <span className="font-medium">{c.code}</span>
                <span className="min-w-0 break-words text-right text-meta text-[var(--text-muted)]">{c.name}</span>
              </button>
            ))}
            {results.length === 0 && <p className="text-meta text-[var(--text-muted)] px-3 py-2">No matching currency</p>}
          </div>
        </div>
      )}
    </div>
  )
}
