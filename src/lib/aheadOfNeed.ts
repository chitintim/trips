/**
 * Code fetched before anybody asked for it (the other tabs, the sheets, the expense form, the next screen) is nobody's request: when such a fetch
 * fails, the app refreshes nothing and says nothing. A part the person then asks for says so itself ("Couldn't open … Try again").
 * main.tsx (`vite:preloadError`) and index.html's self-heal both read the count this keeps on the window; keep the name in step.
 */
type Ahead = Window & { __tripsAhead?: number }

/** A file asked for beside the one that was awaited may fail a moment after it. */
export const AFTER_MS = 1_000

export const fetchingAhead = (): boolean => ((window as Ahead).__tripsAhead ?? 0) > 0

/** Runs one such fetch. Never rejects. */
export async function aheadOfNeed(fetchIt: () => Promise<unknown>): Promise<void> {
  const w = window as Ahead
  w.__tripsAhead = (w.__tripsAhead ?? 0) + 1
  try {
    await fetchIt()
  } catch {
    /* the screen that needs it tries again, and says so */
  } finally {
    setTimeout(() => (w.__tripsAhead = (w.__tripsAhead ?? 1) - 1), AFTER_MS)
  }
}
