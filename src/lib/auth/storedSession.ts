/**
 * The sign-in supabase-js keeps in localStorage, read directly. It is used when the network cannot answer: the client gives no session then
 * (an expired token cannot be renewed), although the person is still signed in. Reading it only decides what may be SHOWN from this device;
 * every request still needs a real token (lib/supabase.ts refuses to send one without).
 */
import type { User } from '@supabase/supabase-js'

/** The key supabase-js stores the sign-in under (its default: the first label of the project's host). */
export function sessionStorageKey(url: string = import.meta.env.VITE_SUPABASE_URL as string): string {
  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`
}

/** The stored person, or null: nothing stored, unreadable, or not a whole sign-in (the client removes it when the server refuses it). */
export function readStoredUser(): User | null {
  try {
    const raw = window.localStorage.getItem(sessionStorageKey())
    if (!raw) return null
    const s = JSON.parse(raw) as { access_token?: unknown; refresh_token?: unknown; expires_at?: unknown; user?: User }
    if (!s?.access_token || !s.refresh_token || !s.expires_at || !s.user?.id) return null
    return s.user
  } catch {
    return null
  }
}

/** Takes the sign-in off this device without asking the server (which cannot be reached). */
export function removeStoredSession(): void {
  try {
    const key = sessionStorageKey()
    for (const k of [key, `${key}-code-verifier`, `${key}-user`]) window.localStorage.removeItem(k)
  } catch {
    /* blocked storage: there is nothing stored */
  }
}
