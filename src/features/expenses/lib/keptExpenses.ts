/**
 * Expenses written down without signal. They are on this phone only, and nothing is ever sent by itself: the person adds each one.
 * `trips.kept-expense.<user>.<trip>.<clientId>` = `{ v, savedAt, draft }`: under the person's id, wiped at sign-out with the rest of `trips.`, and never
 * touched by the sweep of old form drafts.
 */
import { useMemo, useSyncExternalStore } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { askToPersist } from '../../../lib/offline/phone'
import type { ExpenseWizardDraft } from '../editor/wizardState'

export const KEPT_LIMIT = 20
const PREFIX = 'trips.kept-expense.'
const CHANGED = 'trips:kept-changed'

export interface KeptExpense {
  tripId: string
  clientId: string
  savedAt: number
  draft: ExpenseWizardDraft
}

export const keptKey = (userId: string, tripId: string, clientId: string) => `${PREFIX}${userId}.${tripId}.${clientId}`

/** The stored entries of one person, as one string: the same while nothing has changed. */
function read(userId: string | undefined, tripId?: string): string {
  if (!userId) return '[]'
  const out: string[] = []
  try {
    const s = window.localStorage
    const start = `${PREFIX}${userId}.${tripId ? `${tripId}.` : ''}`
    for (let i = 0; i < s.length; i++) {
      const key = s.key(i)
      if (!key?.startsWith(start)) continue
      const [trip, clientId] = key.slice(`${PREFIX}${userId}.`.length).split('.')
      out.push(JSON.stringify([trip, clientId, s.getItem(key)]))
    }
  } catch {
    return '[]'
  }
  return JSON.stringify(out.sort())
}

function parse(text: string): KeptExpense[] {
  return (JSON.parse(text) as string[])
    .flatMap((entry) => {
      const [tripId, clientId, raw] = JSON.parse(entry) as [string, string, string]
      try {
        const value = JSON.parse(raw) as { v: number; savedAt: number; draft: ExpenseWizardDraft }
        return value.v === 1 && typeof value.draft?.amount === 'string' ? [{ tripId, clientId, savedAt: value.savedAt, draft: value.draft }] : []
      } catch {
        return []
      }
    })
    .sort((a, b) => a.savedAt - b.savedAt)
}

export const listKept = (userId: string | undefined, tripId?: string): KeptExpense[] => parse(read(userId, tripId))

const changed = () => window.dispatchEvent(new Event(CHANGED))

/** False where the phone did not really store it (read back to be sure), or already holds as many as it may. */
export function keepExpense(userId: string, tripId: string, draft: ExpenseWizardDraft, now: number = Date.now()): boolean {
  try {
    const key = keptKey(userId, tripId, draft.clientId)
    const before = listKept(userId, tripId)
    if (before.length >= KEPT_LIMIT && !before.some((k) => k.clientId === draft.clientId)) return false
    const text = JSON.stringify({ v: 1, savedAt: before.find((k) => k.clientId === draft.clientId)?.savedAt ?? now, draft })
    window.localStorage.setItem(key, text)
    if (window.localStorage.getItem(key) !== text) return false
    // Now there is something on this phone that exists nowhere else.
    askToPersist('unsent')
    changed()
    return true
  } catch {
    return false
  }
}

export function removeKept(userId: string, tripId: string, clientId: string): void {
  try {
    window.localStorage.removeItem(keptKey(userId, tripId, clientId))
    changed()
  } catch {
    // Storage blocked: there was nothing to remove.
  }
}

const subscribe = (notify: () => void) => {
  window.addEventListener(CHANGED, notify)
  window.addEventListener('storage', notify)
  return () => {
    window.removeEventListener(CHANGED, notify)
    window.removeEventListener('storage', notify)
  }
}

export function useKeptExpenses(userId: string | undefined, tripId?: string): KeptExpense[] {
  const text = useSyncExternalStore(subscribe, () => read(userId, tripId), () => '[]')
  return useMemo(() => parse(text), [text])
}

/** `useKeptExpenseCount()` counts all trips (sign-out warns with it); with a trip id, that trip's. */
export function useKeptExpenseCount(tripId?: string): number {
  const { user } = useAuth()
  return useKeptExpenses(user?.id, tripId).length
}
