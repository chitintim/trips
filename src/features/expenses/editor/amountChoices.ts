/**
 * The choices under a box that can be read two ways ("12.505"). Each is the exact amount that will be in the box, in the currency it will be saved in. Where
 * that currency cannot hold the decimal reading, the rounded amount is the choice and says what it was rounded from. Pure: the screen and the state table
 * both take their choices and what a tap does from here.
 */
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { getCurrencyExponent, fromMinorUnits } from '../../../lib/money'
import { formatMoneyMinor } from '../lib/formatMoney'
import { convertExact, convertRounded, readHeld } from './heldMoney'
import { agreement, currencyWords, decimalsWords, type AnswerId, type Question } from './readCurrency'

export interface AmountChoice {
  key: string
  title: string
  note: string
  /** What the box will hold, in minor units of its currency (the back-to-the-old-currency choice: of that one). */
  minor: number
  currency: string
  /** `read`: the reading tapped, as text read one way where it was typed. `then`: the answer sent straight after. `write`: put the rounded amount in the box. */
  read?: string
  then?: { id: AnswerId; agreed?: string }
  write?: number
}

export interface AmountAsk {
  from: string
  choices: AmountChoice[]
}

/** The line over the cards, which counts them. */
export const readingsSentence = (text: string, cards: number) => `"${text}" can be read ${cards === 3 ? 'three' : 'two'} ways.`

export function amountChoices(input: {
  text: string
  /** The currency the box was typed in. */
  from: string
  /** The currency it is in now. */
  to: string
  /** `items`: the items screen, where no second currency question follows a box. */
  place: 'amount' | 'share' | 'items'
  /** The form's currency question as it would stand once the decimal reading were taken. */
  after?: (read: string) => Question | null
}): AmountAsk | null {
  const { from, to, place } = input
  const negative = /^\s*[-−–]/.test(input.text)
  const text = input.text.replace(/^\s*[-−–+]\s*/, '')
  const parsed = parseMoneyInput(text, from)
  if (parsed.ok || !parsed.ambiguous) return null
  const [thousands, decimal] = parsed.choices
  const sign = negative ? '-' : ''
  const money = (minor: number, currency: string) => `${sign}${formatMoneyMinor(minor, currency)}`
  const mark = text.includes(',') ? 'comma' : 'dot'
  const whole = readHeld(thousands.text, from).minor!
  const part = readHeld(decimal.text, from).minor!
  const wholeThere = convertExact(whole, from, to) ?? convertRounded(whole, from, to)
  const out: AmountChoice[] = [{ key: 'thousands', title: money(wholeThere, to), note: `If the ${mark} separates thousands.`, minor: wholeThere, currency: to, read: thousands.text }]

  const number = fromMinorUnits(part, from).toFixed(getCurrencyExponent(from))
  // Rounded only where a digit the currency cannot hold is not a nought: the digits after the one mark, past its decimals.
  const rounds = !/^0*$/.test((text.split(/[.,]/)[1] ?? '').replace(/\D/g, '').slice(getCurrencyExponent(from)))
  const held = convertExact(part, from, to)
  if (held !== null) {
    out.push({ key: 'decimal', title: money(held, to), note: `If the ${mark} is a decimal point.${rounds ? ` Rounded to ${number}.` : ''}`, minor: held, currency: to, read: decimal.text })
    return { from, choices: out }
  }

  const up = convertRounded(part, from, to)
  const why = `If the ${mark} is a decimal point. Rounded from ${number}, because amounts in ${currencyWords(to)} have ${decimalsWords(to)}.`
  if (place === 'items') {
    out.push({ key: 'round', title: money(up, to), note: why, minor: up, currency: to, write: up })
    return { from, choices: out }
  }

  // One tap for the rounding only where the question that would follow is about this box alone.
  const question = input.after?.(decimal.text) ?? null
  const keep = question?.answers.find((a) => a.id === 'keepNumbers')
  const only = question?.kind === 'typed' && question.from === from && keep && !keep.unavailable && keep.changes.length === 1 ? keep.changes[0] : null
  if (only && only.before === formatMoneyMinor(part, from)) {
    const agreed = agreement([{ label: only.label, before: formatMoneyMinor(part, from), after: formatMoneyMinor(up, to) }])
    out.push({ key: 'round', title: money(up, to), note: why, minor: up, currency: to, read: decimal.text, then: { id: 'keepNumbers', agreed } })
    if (question!.answers.some((a) => a.id === 'keepCurrency')) {
      const change = place === 'share' ? 'The whole expense changes' : 'The currency changes'
      out.push({ key: 'back', title: money(part, from), note: `If the ${mark} is a decimal point. ${change} back to ${currencyWords(from)}.`, minor: part, currency: from, read: decimal.text, then: { id: 'keepCurrency' } })
    }
    return { from, choices: out }
  }
  out.push({ key: 'both', title: `${money(up, to)} or ${money(part, from)}`, note: `If the ${mark} is a decimal point. You choose between these two next.`, minor: up, currency: to, read: decimal.text })
  return { from, choices: out }
}
