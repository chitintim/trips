/**
 * Money as the editor holds it. An amount is read ONCE, when it is typed or scanned, in the currency in force at that moment, and kept as exact minor units
 * together with that currency and its exponent. After that it is never read again from what a box shows: a change of currency converts the held number
 * (`convertExact`, or a rounding the person has seen and agreed to), and the box is rewritten from the result.
 */
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { getCurrencyExponent, fromMinorUnits } from '../../../lib/money'

export interface Held {
  /** The box's text this was read from, or written as. */
  text: string
  currency: string
  exp: number
  /** null: blank, or it cannot be read without asking. */
  minor: number | null
}

/** A box's text, read in `currency`. */
export function readHeld(text: string, currency: string): Held {
  const r = parseMoneyInput(text, currency)
  return { text, currency, exp: getCurrencyExponent(currency), minor: r.ok ? r.minor : null }
}

export interface Asked {
  /** The currency the box was typed in, where its text could mean two amounts. */
  from: string
  choices: Array<{ label: string; text: string }>
}

/** The open question of a box that has moved to another currency: it was ambiguous where it was typed, and nobody has said which amount. */
export function askedOf(text: string, held: Held | undefined, currency: string): Asked | null {
  if (!held || held.text !== text || held.minor !== null || held.currency === currency) return null
  const r = parseMoneyInput(text, held.currency)
  return !r.ok && r.ambiguous ? { from: held.currency, choices: r.choices } : null
}

/** Could the box mean two amounts, where it was typed? Only the person's answer (or new typing) may settle that. */
export function isAmbiguous(held: Held): boolean {
  const r = parseMoneyInput(held.text, held.currency)
  return held.minor === null && !r.ok && !!r.ambiguous
}

/** What a box shows for a held number: plain digits that read back as the same number in that currency. */
export function canonicalText(minor: number, currency: string): string {
  const plain = String(fromMinorUnits(minor, currency))
  const read = parseMoneyInput(plain, currency)
  // "1.234" in a four-decimal currency would be asked about: written out in full it cannot be.
  return read.ok && read.minor === minor ? plain : fromMinorUnits(minor, currency).toFixed(getCurrencyExponent(currency))
}

export function heldMinor(minor: number, currency: string): Held {
  return { text: canonicalText(minor, currency), currency, exp: getCurrencyExponent(currency), minor }
}

/** A number off a receipt or a saved row. One with more decimals than the currency has is not rounded: it is held as unread, and the box asks. */
export function heldNumber(value: number, currency: string): Held {
  const exp = getCurrencyExponent(currency)
  const scaled = value * 10 ** exp
  const exact = value >= 0 && Math.abs(scaled - Math.round(scaled)) < 1e-6
  if (exact) return { text: canonicalText(Math.round(scaled), currency), currency, exp, minor: Math.round(scaled) }
  return unread(String(value), currency)
}

/** Text that stays unread in `currency`: a trailing 0 stops "12.505" being taken (or offered) as twelve thousand where there are no decimals. */
export function unread(text: string, currency: string): Held {
  const read = parseMoneyInput(text, currency)
  const safe = read.ok || (read.ambiguous && getCurrencyExponent(currency) === 0) ? `${text}0` : text
  return { text: safe, currency, exp: getCurrencyExponent(currency), minor: null }
}

/** The held value of a box: the one kept from when it was typed or scanned; a box nothing was kept for (an older stored draft) is read now, once. */
export function heldOf(text: string, held: Held | undefined, currency: string): Held {
  return held && held.text === text ? held : readHeld(text, currency)
}

/** The box's amount in `currency`'s minor units, or null: blank, unread, or still held in another currency. */
export function minorIn(text: string, held: Held | undefined, currency: string): number | null {
  const h = heldOf(text, held, currency)
  return h.currency === currency ? h.minor : null
}

/** The same number in another currency's minor units, or null when that currency has too few decimals for it. */
export function convertExact(minor: number, from: string, to: string): number | null {
  const d = getCurrencyExponent(to) - getCurrencyExponent(from)
  if (d >= 0) return minor * 10 ** d
  return minor % 10 ** -d === 0 ? minor / 10 ** -d || 0 : null
}

/** The nearest amount `to` can hold (halves away from zero). Only for a figure shown to the person, before and after, to agree to. */
export function convertRounded(minor: number, from: string, to: string): number {
  const d = getCurrencyExponent(to) - getCurrencyExponent(from)
  if (d >= 0) return minor * 10 ** d
  const scale = 10 ** -d
  return Math.sign(minor) * Math.floor((Math.abs(minor) + scale / 2) / scale) || 0
}

/**
 * A box after the currency changes, when nothing has to be asked: the same number in the new currency. A blank or unreadable box is read now; an ambiguous one
 * stays as it was, unread. `null`: the new currency cannot hold the number, so it stays held in the old one and the person is asked.
 */
export function moveHeld(text: string, held: Held | undefined, from: string, to: string): Held | null {
  const h = heldOf(text, held, from)
  // An ambiguous box is not read by the new currency's rules: it keeps its question. One that could not be read at all is read now.
  if (h.minor === null) return isAmbiguous(h) ? h : readHeld(text, to)
  const minor = convertExact(h.minor, h.currency, to)
  if (minor === null) return null
  return { text: getCurrencyExponent(h.currency) === getCurrencyExponent(to) ? text : canonicalText(minor, to), currency: to, exp: getCurrencyExponent(to), minor }
}
