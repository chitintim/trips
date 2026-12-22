/**
 * A tiny shared store for what the network layer has noticed, so one banner (src/components/layout/OfflineBanner.tsx) can say it:
 *   - `slow`: how many requests have been waiting longer than SLOW_AFTER_MS ("Still trying...");
 *   - `sessionEnded`: the sign-in could not be renewed (see src/lib/auth/authStore.ts); the screen and what was typed on it are kept.
 * Plain module state with subscribe/getSnapshot, so React reads it with useSyncExternalStore and tests need no provider.
 */
export interface NetworkStatus {
  slow: number
  sessionEnded: boolean
}

let state: NetworkStatus = { slow: 0, sessionEnded: false }
const listeners = new Set<() => void>()

function set(next: NetworkStatus) {
  if (next.slow === state.slow && next.sessionEnded === state.sessionEnded) return
  state = next
  listeners.forEach((l) => l())
}

export const networkStatus = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot: (): NetworkStatus => state,
  slowStarted: () => set({ ...state, slow: state.slow + 1 }),
  slowEnded: () => set({ ...state, slow: Math.max(0, state.slow - 1) }),
  setSessionEnded: (ended: boolean) => set({ ...state, sessionEnded: ended }),
  /** Test-only. */
  reset: () => set({ slow: 0, sessionEnded: false }),
}
