import { formatMoney } from '../lib/formatMoney'
import { draftAmountMajor } from '../editor/expenseFormLogic'
import type { ExpenseWizardDraft } from '../editor/wizardState'

const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)

/** What a kept expense is, in one line: how much, who paid and who it is for. */
export function keptWords(draft: ExpenseWizardDraft, me: string | undefined, nameOf: (id: string) => string): string {
  const name = (id: string) => (id === me ? 'you' : nameOf(id))
  const people = draft.participantIds.length > 4 ? [`${draft.participantIds.length} people`] : draft.participantIds.map(name)
  return [formatMoney(draftAmountMajor(draft), draft.currency), `paid by ${name(draft.paidBy)}`, people.length ? `for ${list(people)}` : ''].filter(Boolean).join(' · ')
}
