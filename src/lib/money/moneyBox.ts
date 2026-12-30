/**
 * What a money box holds, read at the moment it is used: every money box keeps the text as typed and reads it here, with the currency it is in.
 * The expense editor's rules (parseMoneyInput, and at most two decimals because the columns keep two) are the rules of every box.
 */
import { parseMoneyInput } from './parseMoneyInput'
import { thirdDecimalMessage } from './thirdDecimal'

/** bookings.amount, options.price and the rough cost are numeric(10,2): from here up the database would refuse with its own words. */
const TOO_LARGE = 100_000_000

/** What a box showed when the sheet opened: the saved number as text, and the currency it was saved in. */
export interface StoredAmount {
  text: string
  currency: string
}

export interface MoneyBoxRead {
  /** Major units. null: blank, or it cannot be used (see `problem`). */
  value: number | null
  /** Why it cannot be saved as it stands, in words (for an amount that could be two, the question). null: blank or fine. */
  problem: string | null
}

/**
 * A saved amount nobody has touched is kept as it is, whatever it looks like: an old row's decimals in yen must not stop the rest of the sheet being saved.
 * A change of the text or of the currency is read like anything typed.
 */
export function readMoneyBox(text: string, currency: string, stored?: StoredAmount): MoneyBoxRead {
  if (text.trim() === '') return { value: null, problem: null }
  if (stored && stored.text === text && stored.currency === currency && Number.isFinite(Number(text))) return { value: Number(text), problem: null }
  const read = parseMoneyInput(text, currency)
  if (!read.ok) return { value: null, problem: read.reason }
  const third = thirdDecimalMessage(read.minor, currency)
  if (third) return { value: null, problem: third }
  if (read.value >= TOO_LARGE) return { value: null, problem: 'That amount is too large.' }
  return { value: read.value, problem: null }
}
