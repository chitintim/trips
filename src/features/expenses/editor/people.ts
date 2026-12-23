/**
 * Who an expense is charged to, against who is on the trip now. To the database an empty list of people means EVERYONE, so the app never sends one: it
 * sends the people the screen states, or nothing at all, which leaves a saved receipt's list as it is.
 */
import { participantSelectionChanged, type ExpenseWizardDraft } from './wizardState'

export const NOBODY_CHOSEN = 'Choose at least one person.'

/** Those still on the trip. (While the roster is not known, nobody can be said to have left.) */
export const onTrip = (ids: string[], roster: string[]): string[] => (roster.length === 0 ? ids : ids.filter((id) => roster.includes(id)))

/** Is there nobody to charge? Ticks on people who have left do not count: a list without anybody would be read as everyone. */
export const nobodyChosen = (ids: string[], roster: string[]): boolean => onTrip(ids, roster).length === 0

/** Those ticked who are no longer on the trip: the screen says so, by name. */
export const leftTheTrip = (ids: string[], roster: string[]): string[] => (roster.length === 0 ? [] : ids.filter((id) => !roster.includes(id)))

/**
 * The form as it is shown and saved: whom the expense can be split between. Someone who has left is kept only where the saved split already has them
 * (`onRecord`), and nobody can be charged without somebody who is still on the trip.
 */
export function asSeen(draft: ExpenseWizardDraft, roster: string[], onRecord: string[] = []): ExpenseWizardDraft {
  const here = onTrip(draft.participantIds, roster)
  const participantIds = here.length === 0 ? [] : draft.participantIds.filter((id) => here.includes(id) || onRecord.includes(id))
  return participantIds.length === draft.participantIds.length ? draft : { ...draft, participantIds }
}

/**
 * The people an itemised save names. 'keep': send none, the saved receipt's list stands (nothing about it was changed, and leaving it alone asks nobody
 * to check again). Otherwise the ticked people who are on the trip, by name.
 */
export function itemisedPeople(input: {
  /** Ticked in "Who was at this meal?". */
  ticked: string[]
  roster: string[]
  /** The record is already an itemised receipt: who it was ticked for when opened, and its stored list (null: "the default people"). */
  saved: { seeded: string[]; stored: string[] | null } | null
  /** Who "the default people" are now. */
  defaults: string[]
}): string[] | 'keep' {
  const { ticked, roster, saved, defaults } = input
  const chosen = onTrip(ticked, roster)
  if (!saved || participantSelectionChanged(chosen, onTrip(saved.seeded, roster))) return chosen
  // A list that was never stored means whoever the default is now: kept only while that is who the screen shows.
  return saved.stored !== null || !participantSelectionChanged(chosen, defaults) ? 'keep' : chosen
}
