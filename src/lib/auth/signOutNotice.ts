/**
 * Two things the sign-in page has to say after a sign-out it did not see itself. Kept in sessionStorage (a full page load happens in between),
 * under keys that lib/signOut.ts does not wipe.
 */
export type SignedOutNotice = 'here' | 'ended'
const KEY = 'signed-out-notice'

function set(value: SignedOutNotice) {
  try {
    window.sessionStorage.setItem(KEY, value)
  } catch {
    /* blocked storage: the sign-in page says nothing */
  }
}
/** Signed out on this phone, without the server. */
export const markSignedOutHere = () => set('here')
/** The server refused a sign-in that was only being shown from this device. */
export const markSignInRefused = () => set('ended')

export function readSignedOutNotice(): SignedOutNotice | null {
  try {
    const v = window.sessionStorage.getItem(KEY)
    return v === 'here' || v === 'ended' ? v : null
  } catch {
    return null
  }
}
export function clearSignedOutNotice(): void {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
