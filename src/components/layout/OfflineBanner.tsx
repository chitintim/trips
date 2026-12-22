import { useEffect, useState, useSyncExternalStore } from 'react'
import { Offline } from '../ui/illustrations'
import { networkStatus } from '../../lib/errors/networkStatus'
import { appPath } from '../../lib/appPath'
import { bannerMessage } from './bannerMessage'

/**
 * The one strip at the top that tells the truth about the connection (UX_REDESIGN.md Part 4 "Illustrations"). Mounted once in AppShell.
 *   - Offline (navigator.onLine + the online/offline events): nothing is queued or retried for later, so it says changes won't save.
 *     A save attempted now fails at once with a clear message and keeps what was typed on the screen.
 *   - Sign-in ended: the token could not be renewed. The page stays as it is; "Sign in again" opens the login page in a new tab so nothing typed is lost.
 *   - Slow: a request has been waiting a few seconds ("Still trying"); it gives up and says so after its time limit (src/lib/errors/fetchTimeout.ts).
 */
export function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine)
  const net = useSyncExternalStore(networkStatus.subscribe, networkStatus.getSnapshot, networkStatus.getSnapshot)

  useEffect(() => {
    const goOffline = () => setIsOffline(true)
    const goOnline = () => setIsOffline(false)
    window.addEventListener('offline', goOffline)
    window.addEventListener('online', goOnline)
    return () => {
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('online', goOnline)
    }
  }, [])

  const text = bannerMessage({ offline: isOffline, sessionEnded: net.sessionEnded, slow: net.slow })
  if (!text) return null
  const showSignIn = !isOffline && net.sessionEnded

  return (
    <div
      role="status"
      className="flex items-center gap-2 bg-[var(--surface-warn-soft)] dark:bg-warn-950 border-b border-[var(--border-warn-soft)] dark:border-warn-800 px-4 py-2 text-sm text-[var(--text-warn-on-soft)] dark:text-warn-300"
    >
      <Offline className="w-8 h-6 shrink-0 text-[var(--text-warn)]" />
      <span className="flex-1">{text}</span>
      {showSignIn && (
        <a
          href={appPath('login')}
          target="_blank"
          rel="noopener"
          className="min-h-11 inline-flex items-center px-2 font-semibold underline underline-offset-2"
        >
          Sign in again
        </a>
      )}
    </div>
  )
}
