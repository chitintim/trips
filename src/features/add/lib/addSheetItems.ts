import type { IconName } from '../../../components/ui'
import { canCreate } from '../../actions/lib/todoModel'
import { countsTowardActions } from '../../actions/lib/actionStatus'
import { INTENT_TILES, MEMBER_HAPPENING_HINT, type AddIntent } from '../../plan/lib/addFlow'

export type AddSheetKey = 'expense' | AddIntent | 'todo' | 'note'

export interface AddSheetItem {
  key: AddSheetKey
  icon: IconName
  title: string
  hint: string
}

export interface AddSheetFacts {
  /** From `useAddIntents`: what may go on the plan. */
  intents: ReadonlyArray<AddIntent>
  /** Not somebody who runs the trip (their plans are their own). */
  isMember: boolean
  /** Runs the trip: organiser, creator or site admin. */
  canManage: boolean
  /** `tripWriteState(trip)`: archived takes nothing, locked money takes no expense. */
  archived: boolean
  moneyLocked: boolean
  finished: boolean
  /** The viewer's row on the trip, or null when they are not on it (a site admin looking in). */
  me: { user_id: string; active?: boolean | null; confirmation_status?: string | null } | null
}

const INTENT_ICON: Record<AddIntent, IconName> = { happening: 'plan', question: 'question', idea: 'idea' }

/** The rows of the Add sheet, in their fixed order; a row the person may not use is left out. No rows: there is no Add button. */
export function addSheetItems({ intents, isMember, canManage, archived, moneyLocked, finished, me }: AddSheetFacts): AddSheetItem[] {
  if (archived) return []
  const onTrip = !!me && me.active !== false
  const items: AddSheetItem[] = []
  if (!moneyLocked && (onTrip || canManage)) items.push({ key: 'expense', icon: 'receipt', title: 'Expense', hint: 'Scan a receipt or enter it yourself' })
  for (const tile of INTENT_TILES) {
    if (!intents.includes(tile.intent)) continue
    items.push({ key: tile.intent, icon: INTENT_ICON[tile.intent], title: tile.title, hint: tile.intent === 'happening' && isMember ? MEMBER_HAPPENING_HINT : tile.hint })
  }
  // To-dos: the same rule as the to-dos sheet (somebody still in a trip that is not over).
  if (me && canCreate({ userId: me.user_id, isOrganizer: canManage, isParticipant: countsTowardActions(me), finished, whoSupported: false })) {
    items.push({ key: 'todo', icon: 'todos', title: 'To-do', hint: 'For you, one person or everyone' })
  }
  if (onTrip) items.push({ key: 'note', icon: 'note', title: 'Note', hint: 'Something for the group to read' })
  return items
}
