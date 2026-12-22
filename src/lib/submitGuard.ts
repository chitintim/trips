import { useRef } from 'react'

/**
 * Stops a save from running twice at once. A button that disables itself through React state is still clickable for the moment before the next render, so a
 * quick double click (or a double tap) used to start two saves (two plan entries on the live site, LIVE-UX-01). This guard is a plain flag outside React state:
 * the second call, made while the first is still running, does nothing and says so.
 *
 * It is the FIRST line of defence. The second is the id the form made when it opened: every save RPC (`save_expense`, `save_booking`, `create_trip_v2`, ...)
 * answers a repeat of the same id with "replayed", so even a retry after a dropped connection cannot make a second thing.
 *
 * Same behaviour as the expense editor's own guard (src/features/expenses/editor/submitGuard.ts); this one is for everyone else, plus a hook.
 */
export interface SubmitGuard {
  /** Run `fn` unless a run is already in progress. Resolves to { ran: false } for the ignored call. The flag is always released, even when `fn` throws. */
  run<T>(fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>
  readonly busy: boolean
}

export function createSubmitGuard(): SubmitGuard {
  let busy = false
  return {
    get busy() {
      return busy
    },
    async run<T>(fn: () => Promise<T>) {
      if (busy) return { ran: false as const }
      busy = true
      try {
        return { ran: true as const, value: await fn() }
      } finally {
        busy = false
      }
    },
  }
}

/** One guard per mounted form: `const guard = useSubmitGuard()`, then `onClick={() => void guard.run(handleSave)}`. */
export function useSubmitGuard(): SubmitGuard {
  const ref = useRef<SubmitGuard | null>(null)
  if (!ref.current) ref.current = createSubmitGuard()
  return ref.current
}

/**
 * A fresh id for a thing a form is about to create. Make it ONCE when the form opens (`useRef(newClientId())` or `useState(newClientId)`) and send it with
 * every attempt, so a retry or a double tap can only ever make one row. Make a new one after a successful save, or when the form is opened again.
 */
export function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // very old browsers: RFC 4122 version 4 from Math.random (only used as an id the person's own save carries, never as a secret)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
