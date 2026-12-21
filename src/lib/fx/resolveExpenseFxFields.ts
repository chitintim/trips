/**
 * Shared FX-field resolution for every client-side expense INSERT/UPDATE
 * path (wizard, quick capture, chat-proposal apply). Fixes the money-path
 * bug where the auto-fetched rate shown in the ReviewStep preview was never
 * persisted: `fx_rate` stayed null unless the user typed a manual override,
 * so computeBalances excluded every foreign-currency expense from the math.
 *
 * Rules:
 *   - Same currency as the trip base -> all-null fields (balances treats
 *     same-currency as rate 1 without needing a stored rate).
 *   - Manual override -> rate_source 'manual', base_currency_amount derived
 *     from it (fx_rate_date stays null: there's no market date for it).
 *   - Otherwise -> fetchRate(); when the lookup fails the fields are null AND
 *     `lookupFailed` is true. A caller that is about to WRITE must stop on
 *     `lookupFailed` (throw `FxLookupError`): a failed lookup is never saved as
 *     a null rate over a stored one, and never saves a foreign-currency
 *     expense with no rate. NEVER throws.
 *   - `fxForExpenseEdit` decides whether an edit needs the fields at all: an
 *     edit of the wording, category, people or split of an expense whose
 *     currency, amount, date and manual rate did not change sends NO fx fields.
 */
import { fetchRate } from './fetchRate'
import { todayLocal } from '../localDate'
import { toMinorUnits, fromMinorUnits } from '../money'

export interface ExpenseFxFields {
  fx_rate: number | null
  fx_rate_date: string | null
  base_currency_amount: number | null
  rate_source: string | null
  /** True only when a rate was needed and could not be found (offline, unknown pair, service down). Never set on a successful or same-currency result. */
  lookupFailed?: boolean
}

export const FX_LOOKUP_MESSAGE = "Couldn't get the exchange rate. Check your connection or enter the rate yourself."

/** Thrown by a save that needed an exchange rate and could not get one. `hint` matches what the database says in the same situation. */
export class FxLookupError extends Error {
  hint = 'fx_rate_required'
  constructor() {
    super(FX_LOOKUP_MESSAGE)
    this.name = 'FxLookupError'
  }
}

const NULL_FX: ExpenseFxFields = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }

/** amount x rate, rounded ONCE to the base currency's minor unit (never a raw float product). */
function convert(amountMajor: number, rate: number, baseCurrency: string): number {
  return fromMinorUnits(toMinorUnits(amountMajor * rate, baseCurrency), baseCurrency)
}

export async function resolveExpenseFxFields(params: {
  amountMajor: number
  currency: string
  baseCurrency: string
  /** YYYY-MM-DD */
  paymentDate: string
  /** Parsed manual override rate, if the user entered one. */
  manualRate?: number | null
  /** YYYY-MM-DD, injectable for tests; defaults to today. */
  today?: string
}): Promise<ExpenseFxFields> {
  const { amountMajor, currency, baseCurrency, paymentDate, manualRate } = params
  if (currency === baseCurrency) return { ...NULL_FX }

  if (manualRate != null && manualRate > 0) {
    return {
      fx_rate: manualRate,
      fx_rate_date: null,
      base_currency_amount: convert(amountMajor, manualRate, baseCurrency),
      rate_source: 'manual',
    }
  }

  try {
    const today = params.today ?? todayLocal()
    const result = await fetchRate(paymentDate, currency, baseCurrency, today)
    if (!result) return { ...NULL_FX, lookupFailed: true }
    return {
      fx_rate: result.rate,
      fx_rate_date: result.date,
      base_currency_amount: convert(amountMajor, result.rate, baseCurrency),
      rate_source: result.source,
    }
  } catch {
    // The caller decides: a write must not go ahead with no rate (see FxLookupError).
    return { ...NULL_FX, lookupFailed: true }
  }
}

/** Per-split base_currency_amount for a resolved rate (null when no rate). Rounded once to the base currency's minor unit. */
export function splitBaseCurrencyAmount(splitAmountMajor: number, fx: ExpenseFxFields, baseCurrency?: string): number | null {
  if (fx.fx_rate == null) return null
  return baseCurrency ? convert(splitAmountMajor, fx.fx_rate, baseCurrency) : splitAmountMajor * fx.fx_rate
}

/** What an edit needs to know about the expense as it is stored. */
export interface StoredFx {
  currency: string
  /** Minor units of the stored amount, in its own currency. */
  amountMinor: number
  payment_date: string
  fx_rate: number | null
  fx_rate_date: string | null
  base_currency_amount: number | null
  rate_source: string | null
}

/**
 * The exchange-rate fields an EDIT should send.
 *   send  = the fields to put in the save (null = send none, so the stored rate is left alone).
 *   forSplits = the fields to compute the splits' base amounts from (the stored ones when nothing about the rate changed).
 * The fields are re-resolved only when the currency, the amount (in minor units), the date or the manual rate changed. When they changed and no rate can
 * be had, this throws `FxLookupError` (nothing is saved; the stored rate is never overwritten with null).
 */
export async function fxForExpenseEdit(params: {
  stored: StoredFx
  currency: string
  amountMajor: number
  paymentDate: string
  baseCurrency: string
  /** The manual rate typed on the form (already parsed), or null. */
  manualRate: number | null
  /** Injectable for tests; defaults to resolveExpenseFxFields. */
  resolve?: typeof resolveExpenseFxFields
}): Promise<{ send: ExpenseFxFields | null; forSplits: ExpenseFxFields }> {
  const { stored, currency, amountMajor, paymentDate, baseCurrency, manualRate } = params
  const storedManual = stored.rate_source === 'manual' ? stored.fx_rate : null
  const changed =
    currency !== stored.currency ||
    toMinorUnits(amountMajor, currency) !== stored.amountMinor ||
    paymentDate !== stored.payment_date ||
    (manualRate ?? null) !== (storedManual ?? null)
  if (!changed) {
    return {
      send: null,
      forSplits: { fx_rate: stored.fx_rate, fx_rate_date: stored.fx_rate_date, base_currency_amount: stored.base_currency_amount, rate_source: stored.rate_source },
    }
  }
  const fx = await (params.resolve ?? resolveExpenseFxFields)({ amountMajor, currency, baseCurrency, paymentDate, manualRate })
  if (fx.lookupFailed) throw new FxLookupError()
  return { send: fx, forSplits: fx }
}
