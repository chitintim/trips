/**
 * The ONE rule for what a trip still lets people change, so every screen agrees and no control is offered for a write the database will refuse:
 *  - an archived trip is read-only for everyone (guard_archived_trip). The exceptions it allows: confirming or disputing a payment already marked as paid,
 *    taking it back, leaving, hiding, switching a calendar or invite link off;
 *  - frozen balances close the money: expenses, who had what, carried balances and payments recorded by hand. Marking a listed payment as paid stays.
 */
import { isArchived } from './lifecycle'

export type WriteBlock = 'archived' | 'frozen'

export interface TripWriteViewer {
  isSiteAdmin?: boolean
  /** Active participant with role 'organizer'. */
  isTripOrganizer?: boolean
  isTripCreator?: boolean
}

export interface TripWriteState {
  archived: boolean
  frozen: boolean
  /** Why nothing on the trip can be added or changed (null = it can). */
  readOnly: 'archived' | null
  /** Why expenses, who had what, carried balances and hand-recorded payments cannot be written. */
  moneyLocked: WriteBlock | null
  /** May mark a listed payment as paid. Confirming one already marked as paid is always allowed. */
  canMarkPaid: boolean
  /** Runs the trip (organiser, creator or site admin) and the trip can be changed. */
  canManage: boolean
  /** May unarchive: the same people who get the menu entry (lifecycleMenu). */
  canUnarchive: boolean
}

export function tripWriteState(trip: object | null | undefined, viewer: TripWriteViewer = {}): TripWriteState {
  const archived = isArchived(trip)
  const frozen = !!(trip as { settlement_snapshot?: unknown } | null | undefined)?.settlement_snapshot
  const manages = !!(viewer.isSiteAdmin || viewer.isTripOrganizer)
  return {
    archived,
    frozen,
    readOnly: archived ? 'archived' : null,
    moneyLocked: archived ? 'archived' : frozen ? 'frozen' : null,
    canMarkPaid: !archived,
    canManage: !archived && (manages || !!viewer.isTripCreator),
    canUnarchive: archived && manages,
  }
}

export const ARCHIVED_BANNER = 'This trip is archived. You can read it, but nothing on it can be added or edited, and it sends no reminders. A payment already sent can still be confirmed.'
export const ARCHIVED_REFUSAL = 'This trip is archived, so it can’t be changed.'
export const FROZEN_REFUSAL = 'Balances are frozen, so expenses can’t be added or changed.'
