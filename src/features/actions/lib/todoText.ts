/** Words a to-do is shown with, shared by its row and its sheet. */
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { TodoView } from './todoModel'

/** The bring list's title carries a rucksack in the wording shared with the emails; on screen it is only words. */
export function shownTitle(title: string): string {
  return title.replace(/^\u{1F392}\s*/u, '')
}

export function firstNameIn(participants: ReadonlyArray<ParticipantWithUser>, id: string | null | undefined): string | null {
  const u = id ? participants.find((p) => p.user_id === id)?.user : null
  return ((u?.full_name || u?.email || '') as string).split(' ')[0] || null
}

/** The tick circle's name. `onBehalfOf` is set when an organiser ticks for somebody else. */
export function tickLabel(view: Pick<TodoView, 'mode' | 'title' | 'done'>, checked: boolean, onBehalfOf: string | null): string {
  if (view.mode === 'everyone') return `Mark yours ${checked ? 'not done' : 'done'} for "${view.title}"`
  return `Mark "${view.title}" ${view.done ? 'not done' : 'done'}${onBehalfOf ? ` for ${onBehalfOf}` : ''}`
}
