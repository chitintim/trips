/**
 * Reads a typed number the way a person means it, for every money-ish field (amount, custom split, line price, exchange rate) and the
 * percentage / share fields. `parseFloat` read "12,50" as 12 and "1,234.50" as 1, which saved the wrong amount without a word.
 *
 * Rules (English and European habits both work, nothing is guessed when it could mean two things):
 *   - spaces, no-break spaces, apostrophes (1'234) and typographic apostrophes are ignored;
 *   - a minus sign, letters or symbols are refused (type the number only; the currency is the picker next to it);
 *   - both "," and "." present: the LAST one is the decimal point and the other is the thousands mark ("1.234,50", "1,234.50");
 *     the thousands mark must really group by three ("1,23.4" is refused);
 *   - one kind of mark, once, with 1-2 digits after it (or exactly as many as the currency has): a decimal point ("12,50", "12.5", "5,500" in a 3-decimal currency);
 *   - one kind of mark, once, with exactly 3 digits after it (and 1-3 digits before it) is read without asking only where it means one thing in the way the
 *     app itself writes money (a comma between thousands, a dot before decimals): a comma in a currency with no decimals is thousands ("1,234" JPY), and
 *     a dot in a 3-decimal currency is the decimal point ("1.234" KWD). Every other case could be either, so it is AMBIGUOUS: the result is
 *     { ok: false, ambiguous: true, choices } with the two readings and the person taps one ("12.505" GBP is 12,505.00 or 12.51; "500.125" JPY is
 *     500,125 or 500; "1,000" KWD is 1,000.000 or 1.000);
 *   - one kind of mark repeated ("1,234,567"): thousands, and it must group by three;
 *   - more decimals than the currency has: refused with a plain message ("GBP has 2 decimal places");
 *   - at 1,000,000,000 or more: refused (the database refuses it too).
 *
 * Returns { ok: true, value, minor } (value in major units, minor the exact integer in the currency's minor units) or { ok: false, reason, empty }.
 * `empty` is true for a blank field, so a screen can stay quiet until the person types. Never throws, never uses floating point to build the number
 * (the digits are read as text and divided once).
 */
import { getCurrencyExponent } from './currencyExponent'
import { formatMoney } from './format'

/** One way to read an ambiguous amount: `label` is how it prints ("£12,505.00"), `text` is what to put in the field so it reads the same way every time ("12505.00"). */
export interface MoneyChoice {
  label: string
  text: string
}
export type MoneyParse =
  | { ok: true; value: number; minor: number }
  | { ok: false; reason: string; empty: boolean; ambiguous?: false; choices?: undefined }
  | { ok: false; reason: string; empty: false; ambiguous: true; choices: [MoneyChoice, MoneyChoice] }
export type DecimalParse = { ok: true; value: number } | { ok: false; reason: string; empty: boolean }

const MAX_MAJOR = 1_000_000_000
const BAD = "That number doesn't look right. Use digits with one decimal point, like 12.50."

function fail(reason: string, empty = false): { ok: false; reason: string; empty: boolean } {
  return { ok: false, reason, empty }
}

function decimalsMessage(currency: string, exponent: number): string {
  return exponent === 0 ? `${currency} has no decimal places.` : `${currency} has ${exponent} decimal place${exponent === 1 ? '' : 's'}.`
}

/** Does `intPart` (digits and one kind of thousands mark) group by three: 1-3 digits, then groups of exactly 3? */
function groupsByThree(intPart: string, mark: string): boolean {
  const groups = intPart.split(mark)
  if (groups.length < 2) return true
  if (groups[0].length < 1 || groups[0].length > 3 || /^0\d/.test(groups[0])) return false
  return groups.slice(1).every((g) => g.length === 3)
}

/**
 * Split the cleaned text into integer digits and fraction digits, or explain why it cannot be read.
 * `exponent` is how many decimal digits are allowed; `threeIsThousands` says whether a lone mark followed by exactly 3 digits means thousands.
 */
type Split = { int: string; frac: string } | { error: string } | { ambiguous: { thousands: string; before: string; after: string } }

function split(raw: string, exponent: number, label: string, mode: 'money' | 'decimal' = 'money'): Split {
  const text = raw.replace(/[\s\u00a0\u202f'\u2019]/g, '')
  if (text === '') return { error: '' }
  if (/^[-−–+]/.test(text)) return { error: text.startsWith('+') ? BAD : "Enter the amount without a minus sign." }
  if (!/^[0-9.,]+$/.test(text)) return { error: 'Use numbers only.' }
  if (!/[0-9]/.test(text)) return { error: BAD }

  const lastDot = text.lastIndexOf('.')
  const lastComma = text.lastIndexOf(',')
  const dots = (text.match(/\./g) ?? []).length
  const commas = (text.match(/,/g) ?? []).length
  let intPart: string
  let frac = ''

  if (dots > 0 && commas > 0) {
    const decimalMark = lastDot > lastComma ? '.' : ','
    const thousandsMark = decimalMark === '.' ? ',' : '.'
    const decimalCount = decimalMark === '.' ? dots : commas
    const at = decimalMark === '.' ? lastDot : lastComma
    if (decimalCount !== 1 || text.slice(0, at).includes(decimalMark)) return { error: BAD }
    intPart = text.slice(0, at)
    frac = text.slice(at + 1)
    if (!groupsByThree(intPart, thousandsMark)) return { error: BAD }
    intPart = intPart.split(thousandsMark).join('')
  } else if (dots > 0 || commas > 0) {
    const mark = dots > 0 ? '.' : ','
    const count = dots > 0 ? dots : commas
    if (count > 1) {
      // repeated: only thousands marks are possible
      if (!groupsByThree(text, mark)) return { error: BAD }
      intPart = text.split(mark).join('')
    } else {
      const at = text.indexOf(mark)
      const before = text.slice(0, at)
      const after = text.slice(at + 1)
      const threeAfter = mode === 'money' && after.length === 3 && before.length >= 1 && before.length <= 3 && !/^0/.test(before)
      if (threeAfter && exponent === 0 && mark === ',') {
        intPart = before + after // the app's own thousands mark, in a currency with no decimals
      } else if (threeAfter && !(exponent === 3 && mark === '.')) {
        if (!/^[0-9]+$/.test(before) || !/^[0-9]+$/.test(after)) return { error: BAD }
        return { ambiguous: { thousands: before + after, before, after } }
      } else {
        intPart = before === '' ? '0' : before
        frac = after
      }
    }
  } else {
    intPart = text
  }
  if (intPart === '') intPart = '0'
  if (!/^[0-9]+$/.test(intPart) || (frac !== '' && !/^[0-9]+$/.test(frac))) return { error: BAD }
  // drop trailing zeros that are not real precision ("12.500" in a 2-decimal currency is 12.50), but never accept a real third digit
  const trimmedFrac = frac.replace(/0+$/, '')
  if (trimmedFrac.length > exponent) return { error: label }
  return { int: intPart.replace(/^0+(?=\d)/, ''), frac: frac.slice(0, Math.max(trimmedFrac.length, 0)) }
}

/** Any decimal number (a percentage, a share count, an exchange rate) with at most `maxDecimals` digits after the point. Comma decimals work. */
export function parseDecimalInput(text: string, opts: { maxDecimals?: number; max?: number; label?: string } = {}): DecimalParse {
  const maxDecimals = opts.maxDecimals ?? 8
  const label = opts.label ?? (maxDecimals === 0 ? 'Use a whole number.' : `Use at most ${maxDecimals} decimal places.`)
  const parts = split(text ?? '', maxDecimals, label, 'decimal')
  if ('error' in parts) return parts.error === '' ? fail('Enter a number.', true) : fail(parts.error)
  if ('ambiguous' in parts) return fail(BAD) // unreachable: a plain decimal field never asks
  const value = Number(parts.frac ? `${parts.int}.${parts.frac}` : parts.int)
  if (!Number.isFinite(value) || value >= (opts.max ?? MAX_MAJOR)) return fail("That number is too large.")
  return { ok: true, value }
}

/** An amount of money in `currency`: see the rules in the file header. */
export function parseMoneyInput(text: string, currency: string): MoneyParse {
  const exponent = getCurrencyExponent(currency)
  const code = (currency || '').toUpperCase()
  const parts = split(text ?? '', exponent, decimalsMessage(code, exponent))
  if ('error' in parts) return parts.error === '' ? fail('Enter an amount.', true) : fail(parts.error)
  if ('ambiguous' in parts) {
    const { thousands, before, after } = parts.ambiguous
    // The decimal reading, rounded half up to the currency's decimals with whole-number arithmetic (never floating point).
    const keep = before.length + exponent
    let rounded = BigInt((before + after).slice(0, keep))
    if ((before + after).charCodeAt(keep) >= 53) rounded += 1n // '5' or more
    const asText = (digits: string) => {
      const d = digits.padStart(exponent + 1, '0')
      return exponent === 0 ? d : `${d.slice(0, d.length - exponent)}.${d.slice(d.length - exponent)}`
    }
    const thousandsText = asText(thousands + '0'.repeat(exponent))
    const decimalText = asText(rounded.toString())
    const choices: [MoneyChoice, MoneyChoice] = [
      { label: formatMoney(Number(thousandsText), code, { mode: 'exact' }), text: thousandsText },
      { label: formatMoney(Number(decimalText), code, { mode: 'exact' }), text: decimalText },
    ]
    return { ok: false, reason: `Did you mean ${choices[0].label} or ${choices[1].label}?`, empty: false, ambiguous: true, choices }
  }
  const fracPadded = parts.frac.padEnd(exponent, '0')
  const minor = Number(parts.int + fracPadded)
  if (!Number.isFinite(minor) || parts.int.length > 9 || Number(parts.int) >= MAX_MAJOR) return fail("That amount is too large.")
  return { ok: true, value: minor / 10 ** exponent, minor }
}

/** The amount as a number in major units, or 0 when the text is blank or cannot be read (callers that need the reason call parseMoneyInput). */
export function moneyToMajor(text: string, currency: string): number {
  const r = parseMoneyInput(text, currency)
  return r.ok ? r.value : 0
}

/** A decimal number as a number, or `fallback` when blank or unreadable. */
export function decimalOr(text: string, fallback: number, opts: { maxDecimals?: number } = {}): number {
  const r = parseDecimalInput(text, opts)
  return r.ok ? r.value : fallback
}
