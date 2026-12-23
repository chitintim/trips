/**
 * "Did you pay Sam £52.00?": remembers, on this device only, that the person tapped a pay or copy button, so the question can be asked when they come back
 * (also after iOS reloads the page). Nothing here ever marks a payment: only the person's own "Yes" does, in PayReturnPrompt.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

export interface PendingPayment {
  userId: string
  tripId: string
  /** The frozen payment row being paid; null for a payment that will be recorded new. */
  settlementId: string | null
  toUserId: string
  toName: string
  amountMinor: number
  currency: string
  /** How they set out to pay, e.g. "PayPal". */
  method: string
  /** The id a new record is saved under, so answering twice records once. */
  clientId: string
  startedAt: number
}

const KEY = 'trips:pay-return'
const TTL_MS = 24 * 60 * 60 * 1000
const listeners = new Set<() => void>()
let armedHere = false
let returned = false
let cache: { raw: string | null; value: PendingPayment | null } = { raw: null, value: null }

function read(): PendingPayment | null {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(KEY)
  } catch {
    return cache.value
  }
  if (raw !== cache.raw) {
    let value: PendingPayment | null = null
    try {
      value = raw ? (JSON.parse(raw) as PendingPayment) : null
    } catch {
      value = null
    }
    cache = { raw, value }
  }
  return cache.value && Date.now() - cache.value.startedAt < TTL_MS ? cache.value : null
}

function emit() {
  listeners.forEach((l) => l())
}

export function startPayment(p: Omit<PendingPayment, 'startedAt'>): void {
  armedHere = true
  returned = false
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...p, startedAt: Date.now() }))
  } catch {
    cache = { raw: null, value: { ...p, startedAt: Date.now() } }
  }
  emit()
}

const samePayee = (a: Omit<PendingPayment, 'startedAt'>, b: Omit<PendingPayment, 'startedAt'>) =>
  a.userId === b.userId && a.tripId === b.tripId && a.toUserId === b.toUserId && a.settlementId === b.settlementId

/**
 * "I've paid this": ask now, without waiting for the person to leave and come back. A payment to the same person already remembered (they copied or opened it
 * first) is the one asked about, so the question keeps the amount they copied, never silently a newer one.
 */
export function askAboutPayment(p: Omit<PendingPayment, 'startedAt'>): void {
  const known = read()
  if (!known || !samePayee(known, p)) startPayment(p)
  armedHere = true
  returned = true
  emit()
}

/**
 * A copy button: remember the payment so that the question is waiting when the person comes back. It never asks while they are still on the page, and a question
 * already remembered for the same figure (a pay link tapped first) is left as it is.
 */
export function rememberPayment(p: Omit<PendingPayment, 'startedAt'>): void {
  const known = read()
  if (known && samePayee(known, p) && known.amountMinor === p.amountMinor) return
  startPayment(p)
}

export function clearPayment(): void {
  armedHere = false
  returned = false
  cache = { raw: null, value: null }
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
  emit()
}

/** The payment to ask about, once the person has come back (or the page was loaded again since they set out). */
export function usePendingPayment(tripId: string, userId: string | undefined): PendingPayment | null {
  const subscribe = useCallback((l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, [])
  const snapshot = useSyncExternalStore(subscribe, () => {
    const p = read()
    return p && (!armedHere || returned) ? p : null
  })
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'hidden' || !armedHere || returned) return
      returned = true
      emit()
    }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    window.addEventListener('pageshow', back)
    return () => {
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
      window.removeEventListener('pageshow', back)
    }
  }, [])
  return snapshot && snapshot.tripId === tripId && snapshot.userId === userId ? snapshot : null
}
