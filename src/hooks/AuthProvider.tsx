import { useEffect, type ReactNode } from 'react'
import { authStore } from '../lib/auth/authStore'

/**
 * Opens the app's single auth subscription as soon as the app mounts (not when the first screen that needs the user happens to render),
 * so the session, the cache clearing on a change of person and the once-a-session time-zone save all start together.
 * useAuth() keeps working without it: the first caller starts the same shared store.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    authStore.start()
  }, [])
  return <>{children}</>
}
