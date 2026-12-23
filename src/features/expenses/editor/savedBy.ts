/** Who saved the change the form has just found, from the expense's history. "Someone else" whenever the history does not say. */
import { formatDateTime } from '../../../lib/time'
import type { ExpenseHistoryRow } from '../../../lib/queries/useExpenseUndo'
import { plainName } from './plainName'
import type { SavedBy } from './RebaseSheet'

export function savedBy(rows: ExpenseHistoryRow[] | undefined, input: { since: string; me: string | undefined; nameOf: (id: string) => string; zone: string }): SavedBy {
  const theirs = (rows ?? []).filter((r) => r.action === 'update' && r.actor && r.actor !== input.me && Date.parse(r.at) > Date.parse(input.since))
  const names = [...new Set(theirs.map((r) => plainName(input.nameOf(r.actor!))))]
  if (names.length === 0) return { line: 'Someone else saved a change while you were editing.', whose: 'someone else' }
  const when = formatDateTime(theirs.reduce((last, r) => (Date.parse(r.at) > Date.parse(last) ? r.at : last), theirs[0].at), input.zone)
  if (names.length === 1) return { line: `${names[0]} saved a change on ${when}.`, whose: names[0] }
  const all = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return { line: `${all} saved changes. The last was on ${when}.`, whose: 'others' }
}
