/**
 * Stops a save from running twice at once. A button that disables itself through React state is still clickable for the moment before the next render, so a
 * quick double click (or a double tap) used to start two saves (two expenses on the live site, LIVE-UX-01). This guard is a plain flag outside React state:
 * the second call, made while the first is still running, does nothing and says so.
 *
 * The expense id also protects the database side (`save_expense` answers a repeat of the same id with "replayed"), so even a retry after a dropped connection
 * cannot make a second expense. This guard is the first line, that id the second.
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
