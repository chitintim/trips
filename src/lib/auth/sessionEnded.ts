/**
 * "Your sign-in has ended" without throwing the person off the screen. Called when a signed-in person's token could not be renewed.
 * The auth store (authStore.ts) keeps the last person and the page they are on; the banner (OfflineBanner.tsx) says what happened and offers
 * "Sign in again" in a new tab, so what they typed is not lost. When they sign in (in that tab or this one) the flag clears.
 */
import { networkStatus } from '../errors/networkStatus'

/** When the last "sign-in ended" was noticed (ms since epoch), so a SIGNED_OUT event that follows can be told from a deliberate sign-out. */
let endedAt = 0
export const SESSION_ENDED_WINDOW_MS = 15_000

export function markSessionEnded(now: number = Date.now()): void {
  endedAt = now
  networkStatus.setSessionEnded(true)
}

export function clearSessionEnded(): void {
  endedAt = 0
  networkStatus.setSessionEnded(false)
}

/** True when a sign-out event right now is the session expiring, not the person pressing Sign out. */
export function signOutLooksInvoluntary(now: number = Date.now()): boolean {
  return endedAt > 0 && now - endedAt <= SESSION_ENDED_WINDOW_MS
}
