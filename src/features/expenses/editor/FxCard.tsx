import { useEffect, useState } from 'react'
import { Button, Input, Skeleton } from '../../../components/ui'
import { fetchRate } from '../../../lib/fx'
import { formatMoney } from '../lib/formatMoney'
import { parseDecimalInput } from '../../../lib/money/parseMoneyInput'
import type { ExpenseWizardDraft } from './wizardState'
import { draftAmountMajor } from './expenseFormLogic'

export interface FxCardProps {
  draft: ExpenseWizardDraft
  onChange: (patch: Partial<ExpenseWizardDraft>) => void
  baseCurrency: string
  /** It is being written down on the phone: no rate is looked for now. */
  later?: boolean
  /** The rate a saved expense was stored with. */
  stored?: { currency: string; date: string; amount: number; rate: number | null }
  /** Today on the trip's calendar: the latest day a rate is asked for. */
  today: string
}

/**
 * The conversion in one line, shown only when the expense currency differs from
 * the trip's: rate at the payment date, and "Change the rate" for a manual
 * override that writes rate_source='manual'.
 */
export function FxCard({ draft, onChange, baseCurrency, later, stored, today }: FxCardProps) {
  const amountMajor = draftAmountMajor(draft)
  const sameCurrency = draft.currency === baseCurrency
  const [autoRate, setAutoRate] = useState<number | null>(sameCurrency ? 1 : null)
  const [loadingRate, setLoadingRate] = useState(!sameCurrency)
  const [changing, setChanging] = useState(false)
  const [byKeyboard, setByKeyboard] = useState(false)

  useEffect(() => {
    if (sameCurrency) {
      setAutoRate(1)
      setLoadingRate(false)
      return
    }
    let cancelled = false
    setLoadingRate(true)
    fetchRate(draft.paymentDate, draft.currency, baseCurrency, today)
      .then((result) => {
        if (!cancelled) {
          setAutoRate(result?.rate ?? null)
          setLoadingRate(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAutoRate(null)
          setLoadingRate(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [draft.currency, draft.paymentDate, baseCurrency, sameCurrency, today])

  const overrideParse = draft.fxRateOverride ? parseDecimalInput(draft.fxRateOverride, { maxDecimals: 8 }) : null
  const overrideRate = overrideParse?.ok && overrideParse.value > 0 ? overrideParse.value : null
  // While nothing that moves the rate has changed, a save sends none: the stored one is the truth. (A new amount fetches it again, see fxForExpenseEdit.)
  const kept = stored && draft.currency === stored.currency && draft.paymentDate === stored.date && amountMajor === stored.amount ? stored.rate : null
  const effectiveRate = draft.fxRateOverride ? overrideRate : (kept ?? autoRate)
  const baseCurrencyAmount = effectiveRate != null ? amountMajor * effectiveRate : null

  if (sameCurrency) return null
  if (later) return <p className="text-meta text-[var(--text-secondary)]">We'll look up the exchange rate when you add it to the trip.</p>

  const showOverride = changing || !!draft.fxRateOverride || (effectiveRate == null && !loadingRate)

  return (
    <div className="space-y-2">
      {loadingRate && kept === null ? (
        <Skeleton variant="text" lines={1} />
      ) : (
        <div className="flex flex-wrap items-center gap-x-2">
          <p className="text-meta text-[var(--text-secondary)] tabular-nums">
            {baseCurrencyAmount != null && amountMajor > 0 && <>≈{formatMoney(baseCurrencyAmount, baseCurrency)} at </>}
            1 {draft.currency} = {effectiveRate != null ? effectiveRate.toFixed(4) : '?'} {baseCurrency}
            {draft.fxRateOverride ? ' (your rate)' : ''}
          </p>
          {!showOverride && (
            <Button
              variant="quiet"
              size="sm"
              onClick={(e) => {
                // By keyboard the focus goes into the box that takes this button's place. A finger is not given a keyboard it did not ask for.
                setByKeyboard(e.currentTarget.matches(':focus-visible'))
                setChanging(true)
              }}
            >
              Change the rate
            </Button>
          )}
        </div>
      )}

      {effectiveRate == null && !loadingRate && (
        <p className="text-meta text-[var(--text-danger)]" role="alert">
          We couldn't find an exchange rate. Enter one below, for example what your card charged.
        </p>
      )}

      {showOverride && (
        <Input
          label="Your rate (optional)"
          inputMode="decimal"
          placeholder={autoRate != null ? autoRate.toFixed(4) : 'e.g. 0.0053'}
          value={draft.fxRateOverride ?? ''}
          onChange={(e) => onChange({ fxRateOverride: e.target.value || null })}
          error={overrideParse && !overrideParse.ok && !overrideParse.empty ? overrideParse.reason : undefined}
          helperText="Use this if your card statement shows a different rate from ours."
          autoFocus={byKeyboard}
        />
      )}
    </div>
  )
}
