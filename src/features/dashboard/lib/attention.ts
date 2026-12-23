import type { AttentionItem, AttentionKind } from '../../../lib/queries/useTrip'

/** What each thing is called on a trip's card, most urgent first. */
const WORDS: Array<[AttentionKind, (n: number) => string]> = [
  ['offer', () => 'A place is offered to you'],
  ['reply', () => "Say if you're coming"],
  ['confirm_payment', (n) => (n === 1 ? 'Confirm a payment' : `Confirm ${n} payments`)],
  ['respond_payment', (n) => (n === 1 ? 'Answer about a payment' : `Answer about ${n} payments`)],
  ['pay', (n) => `${n} payment${n === 1 ? '' : 's'} to make`],
  ['questions', (n) => `Answer ${n} question${n === 1 ? '' : 's'}`],
  ['receipts', () => 'Say what you had'],
  ['todos', (n) => `${n} overdue to-do${n === 1 ? '' : 's'}`],
  ['offer_place', () => 'Offer a free place'],
]

/**
 * The line under "Needs you": at most two things, most urgent first, then "and 3 more". Empty when the database does not
 * say what they are (or only says kinds this version does not know), and the card then says only "Needs you".
 */
export function attentionLine(items: readonly AttentionItem[] | undefined): string {
  const said = WORDS.flatMap(([kind, words]) => {
    const item = items?.find((i) => i.kind === kind && i.n > 0)
    return item ? [words(item.n)] : []
  })
  const rest = said.length - 2
  return [...said.slice(0, 2), ...(rest > 0 ? [`and ${rest} more`] : [])].join(' · ')
}
