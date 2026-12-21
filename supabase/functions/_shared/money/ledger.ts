/** MANUAL MIRROR of src/lib/money/ledger.ts -- keep the code identical. */
/**
 * The ONE ledger rule (work package W1-D). Every place that turns an expense
 * into base-currency minor units -- the client (balances.ts), the edge mirror
 * (supabase/functions/_shared/money) and the database (trip_ledger_minor) --
 * follows exactly this, so a trip's ledger sums to zero to the minor unit for
 * every currency exponent (0, 2 and 3 decimals).
 *
 * THE RULE
 *  1. An amount is held as an integer in its own currency's minor units, read
 *     from its DECIMAL TEXT (never `x * 100` on a float): 1.005 GBP is 101p,
 *     half away from zero, exactly as SQL `round(numeric)`.
 *  2. A rate is an exact decimal (mantissa + scale). It is never rounded:
 *     live rates carry up to 18 decimals, and a fixed scale would move pennies.
 *  3. base minor = round-half-away-from-zero( srcMinor x rate x 10^baseExp / 10^srcExp ),
 *     in BigInt (SQL: `numeric`, whose multiplication is exact).
 *  4. PLAIN SPLITS (no itemised receipt): the payer is credited the expense's
 *     base total, and that SAME total is shared out over the split rows by
 *     largest remainder, weighted by each row's own-currency minor amount
 *     (rows of one person are added together first). Leftover minor units go
 *     to the biggest fractional remainders; EQUAL remainders go to the smaller
 *     user id (compared as plain text, byte order). With no split weight at all
 *     (no rows, or only zeros) the payer carries the whole expense, so it nets
 *     to nothing instead of leaving money nobody owes. Shares therefore always
 *     sum to the total exactly, whatever the rate.
 *  5. ITEMISED RECEIPTS: each claim is converted on its own; the payer owes
 *     the difference to the receipt total (the "pending" bucket), so those sum
 *     to zero too. (Unchanged rule; only the arithmetic is exact now.)
 *
 * Money is never computed in floating point here. Numbers are accepted only as
 * the shortest decimal text JavaScript prints for them (what PostgREST sent).
 */
import { getCurrencyExponent } from './currencyExponent.ts'

/** An exact decimal: value = mant / 10^scale. */
export interface ExactDecimal {
  mant: bigint
  scale: number
}

const DECIMAL_TEXT = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/

const POW10_CACHE = new Map<number, bigint>()
function pow10(n: number): bigint {
  let v = POW10_CACHE.get(n)
  if (v === undefined) {
    v = 10n ** BigInt(n)
    POW10_CACHE.set(n, v)
  }
  return v
}

/** Parses a number (as its shortest decimal text) or a decimal string into an exact decimal. Throws on anything that is not a finite decimal. */
export function parseDecimal(input: number | string): ExactDecimal {
  if (typeof input === 'number' && !Number.isFinite(input)) throw new Error(`parseDecimal: not a finite number: ${input}`)
  const text = typeof input === 'number' ? String(input) : input.trim()
  const m = DECIMAL_TEXT.exec(text)
  if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) throw new Error(`parseDecimal: not a decimal: ${text}`)
  const frac = m[3] ?? ''
  let mant = BigInt((m[2] || '0') + frac)
  let scale = frac.length - (m[4] ? Number(m[4]) : 0)
  if (scale < 0) {
    mant *= pow10(-scale)
    scale = 0
  }
  return { mant: m[1] === '-' ? -mant : mant, scale }
}

/** num / den (den > 0) rounded half away from zero. */
function divRoundHalfAway(num: bigint, den: bigint): bigint {
  const negative = num < 0n
  const a = negative ? -num : num
  const q = (2n * a + den) / (2n * den)
  return negative ? -q : q
}

function toSafeNumber(v: bigint): number {
  const n = Number(v)
  if (!Number.isSafeInteger(n)) throw new Error('money amount out of range')
  return n
}

/** An amount (decimal text, or a number as printed) as integer minor units of `currency`, half away from zero. 1.005 GBP -> 101. */
export function toMinorExact(amount: number | string, currency: string): number {
  const d = parseDecimal(amount)
  return toSafeNumber(divRoundHalfAway(d.mant * pow10(getCurrencyExponent(currency)), pow10(d.scale)))
}

/**
 * Own-currency minor units to base-currency minor units at `rate` (base per 1 own unit):
 * round-half-away( srcMinor x rate x 10^baseExp / 10^srcExp ). The exponents may differ (JPY 0, GBP 2, KWD 3).
 */
export function convertToBaseMinor(srcMinor: number, srcCurrency: string, baseCurrency: string, rate: number | string): number {
  if (!Number.isInteger(srcMinor)) throw new Error(`convertToBaseMinor: srcMinor must be an integer, got ${srcMinor}`)
  const r = parseDecimal(rate)
  const num = BigInt(srcMinor) * r.mant * pow10(getCurrencyExponent(baseCurrency))
  const den = pow10(getCurrencyExponent(srcCurrency) + r.scale)
  return toSafeNumber(divRoundHalfAway(num, den))
}

/** A major-unit amount in `srcCurrency` straight to base minor units: the two steps above in one call. */
export function amountToBaseMinor(amount: number | string, srcCurrency: string, baseCurrency: string, rate: number | string): number {
  return convertToBaseMinor(toMinorExact(amount, srcCurrency), srcCurrency, baseCurrency, rate)
}

export interface ShareWeight {
  /** The person (user id). Rows with the same key are added together. */
  key: string
  /** Own-currency minor units of that row. Negative or non-integer values count as 0. */
  weight: number
}

/** Byte-order text comparison (matches SQL `COLLATE "C"` on user_id::text). */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Shares `totalMinor` (an integer, any sign) over the weights by largest remainder: floor of each exact share, then the leftover
 * minor units one each to the biggest fractional remainders, ties to the smaller key. Returns null when there is no weight at all
 * (the caller decides who carries it). The shares sum to `totalMinor` exactly.
 */
export function distributeByWeights(totalMinor: number, weights: ShareWeight[]): Map<string, number> | null {
  if (!Number.isInteger(totalMinor)) throw new Error(`distributeByWeights: totalMinor must be an integer, got ${totalMinor}`)
  const byKey = new Map<string, bigint>()
  for (const w of weights) {
    const v = Number.isFinite(w.weight) && w.weight > 0 ? BigInt(Math.round(w.weight)) : 0n
    byKey.set(w.key, (byKey.get(w.key) ?? 0n) + v)
  }
  const entries = [...byKey.entries()].filter(([, v]) => v > 0n).sort((a, b) => compareKeys(a[0], b[0]))
  const sum = entries.reduce((acc, [, v]) => acc + v, 0n)
  if (sum === 0n) return null

  const negative = totalMinor < 0
  const magnitude = BigInt(Math.abs(totalMinor))
  const rows = entries.map(([key, w]) => ({ key, floor: (magnitude * w) / sum, rem: (magnitude * w) % sum }))
  const allocated = rows.reduce((acc, r) => acc + r.floor, 0n)
  let leftover = Number(magnitude - allocated)
  const byRemainder = [...rows].sort((a, b) => (a.rem === b.rem ? compareKeys(a.key, b.key) : a.rem > b.rem ? -1 : 1))
  const extra = new Set<string>()
  for (const r of byRemainder) {
    if (leftover <= 0) break
    extra.add(r.key)
    leftover -= 1
  }
  const out = new Map<string, number>()
  for (const r of rows) {
    const v = toSafeNumber(r.floor) + (extra.has(r.key) ? 1 : 0)
    out.set(r.key, negative ? -v : v)
  }
  return out
}

/**
 * Who owes what of ONE plain (not itemised) expense, in base minor units: the base total shared by largest remainder over the split
 * rows (see rule 4). With no weight the payer carries it all. The values sum to `amountBaseMinor` exactly.
 */
export function planShares(amountBaseMinor: number, splits: ReadonlyArray<{ userId: string; amountSrcMinor: number }>, payerId: string): Map<string, number> {
  const shares = distributeByWeights(
    amountBaseMinor,
    splits.map((s) => ({ key: s.userId, weight: s.amountSrcMinor }))
  )
  return shares ?? new Map([[payerId, amountBaseMinor]])
}
