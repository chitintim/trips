/**
 * "This person has just signed out", for the sign-in page. A full page load happens in between, so it is kept in sessionStorage, under a key that signing out does
 * not wipe (lib/signOut.ts).
 */
const KEY = 'just-signed-out'

export function markJustSignedOut(): void {
  try {
    window.sessionStorage.setItem(KEY, '1')
  } catch {
    /* blocked storage: the sign-in page greets as usual */
  }
}

export function readJustSignedOut(): boolean {
  try {
    return window.sessionStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function forgetJustSignedOut(): void {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
