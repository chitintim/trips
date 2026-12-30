import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { readMoneyBox, type StoredAmount } from '../../../lib/money/moneyBox'
import { WhichAmount } from '../editor/WhichAmount'

export interface MoneyQuestionProps {
  text: string
  currency: string
  /** A saved amount that has not been touched is not asked about. */
  stored?: StoredAmount
  heading?: string
  disabled?: boolean
  /** The tapped reading, as text that reads one way only. */
  onPick: (text: string) => void
  /** See WhichAmount. */
  boxId?: string
}

/** The two readings of a box that could mean two amounts, to be put under it. Nothing otherwise. */
export function MoneyQuestion({ text, currency, stored, heading, disabled, onPick, boxId }: MoneyQuestionProps) {
  const read = parseMoneyInput(text, currency)
  if (read.ok || !read.ambiguous || !readMoneyBox(text, currency, stored).problem) return null
  return <WhichAmount same boxId={boxId} heading={heading} text={text} held={undefined} currency={currency} disabled={disabled} onPick={(c) => onPick(read.choices[c.key === 'thousands' ? 0 : 1].text)} />
}
