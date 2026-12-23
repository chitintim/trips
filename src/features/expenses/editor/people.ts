/**
 * Who an expense is charged to, against who is on the trip now.
 *
 * - Somebody who has left the trip but is on a saved expense stays on it: shown, ticked and marked, and taken off only by unticking them.
 * - Nobody who has left is newly added to anything.
 * - To the database an empty list of people means EVERYONE, so the app never sends one: it sends the people the screen states, or nothing at all,
 *   which leaves a saved receipt's list as it is.
 */
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { participantSelectionChanged, seedParticipantIds, type ExpenseWizardDraft } from './wizardState'

export const NOBODY_CHOSEN = 'Choose at least one person.'

/** Those the screen can show and a save may name (all, while the trip's people are not known). */
export const onTrip = (ids: string[], allowed: string[]): string[] => (allowed.length === 0 ? ids : ids.filter((id) => allowed.includes(id)))

/** Is there nobody to charge? A tick on somebody the screen cannot show does not count: a list without anybody would be read as everyone. */
export const nobodyChosen = (ids: string[], allowed: string[]): boolean => onTrip(ids, allowed).length === 0

/** Those ticked whom the screen cannot show: on a new expense, somebody who left before it was saved. */
export const leftTheTrip = (ids: string[], allowed: string[]): string[] => (allowed.length === 0 ? [] : ids.filter((id) => !allowed.includes(id)))

type Saved = Pick<ExpenseWithDetails, 'participant_ids' | 'splits' | 'line_items' | 'claims'>

/** People on a saved expense who are no longer on the trip: named in its list, sharing its split, or holding items, a table share or leftovers on it. */
export function retainedPeople(expense: Saved | null, active: string[]): string[] {
  if (!expense || active.length === 0) return []
  const on = [...(expense.participant_ids ?? []), ...(expense.splits ?? []).map((s) => s.user_id), ...(expense.claims ?? []).map((c) => c.user_id)]
  return [...new Set(on)].filter((id) => !active.includes(id))
}

/** Whom the editor shows: the people on the trip, and those who have left but are on this expense. */
export const allowedPeople = (expense: Saved | null, active: string[]): string[] => (active.length === 0 ? [] : [...active, ...retainedPeople(expense, active)])

/**
 * Who a saved expense is ticked for as it opens: its list (or the default people), and anyone who has left and is on it some other way (their share of
 * the split, or their claims), who would otherwise be on it without being shown.
 */
export function savedPeople(expense: Saved, defaults: string[], active: string[]): string[] {
  const seeded = seedParticipantIds(expense, defaults)
  const left = retainedPeople(expense, active).filter((id) => !seeded.includes(id) && ((expense.splits ?? []).some((s) => s.user_id === id) || (expense.claims ?? []).some((c) => c.user_id === id)))
  return left.length ? [...seeded, ...left] : seeded
}

/** The form as it is shown and saved: whom the expense can be split between. */
export function asSeen(draft: ExpenseWizardDraft, allowed: string[]): ExpenseWizardDraft {
  const participantIds = onTrip(draft.participantIds, allowed)
  return participantIds.length === draft.participantIds.length ? draft : { ...draft, participantIds }
}

/**
 * The people an itemised save names. 'keep': send none, the saved receipt's list stands (nothing about it was changed, and leaving it alone asks nobody
 * to check again). Otherwise the ticked people the screen shows, by name.
 */
export function itemisedPeople(input: {
  /** Ticked in "Who was at this meal?". */
  ticked: string[]
  allowed: string[]
  /** The record is already an itemised receipt: who it was ticked for when opened, and its stored list (null: "the default people"). */
  saved: { seeded: string[]; stored: string[] | null } | null
  /** Who "the default people" are now, with those who have left and hold something on the receipt. */
  defaults: string[]
}): string[] | 'keep' {
  const { ticked, allowed, saved, defaults } = input
  const chosen = onTrip(ticked, allowed)
  if (!saved || participantSelectionChanged(chosen, onTrip(saved.seeded, allowed))) return chosen
  // A list that was never stored means whoever the default is now: kept only while that is who the screen shows.
  return saved.stored !== null || !participantSelectionChanged(chosen, defaults) ? 'keep' : chosen
}

const listed = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/** Why the database would refuse this save for one of the people on it, in words, or null. */
export function refusedPeople(input: {
  /** The people an itemised save would name. */
  named?: string[] | 'keep'
  /** The people a plain split would give a share to. */
  shares?: string[]
  /** The people who already have a share of the saved split. */
  hadShares: string[]
  active: string[]
  /** People with no record on the trip at all. */
  former: string[]
  nameOf: (id: string) => string
}): string | null {
  const { named, shares, hadShares, active, former, nameOf } = input
  const gone = named && named !== 'keep' ? named.filter((id) => former.includes(id)) : []
  if (gone.length) return `${listed(gone.map(nameOf))} ${gone.length === 1 ? 'is' : 'are'} no longer in this trip's records. Untick them to save. Their share of anything shared moves to the others.`
  const cannot = shares && active.length ? shares.filter((id) => !active.includes(id) && !hadShares.includes(id)) : []
  if (cannot.length) return `${listed(cannot.map(nameOf))} ${cannot.length === 1 ? 'has' : 'have'} left the trip and can't be put in a new split. Untick them to save.`
  return null
}
