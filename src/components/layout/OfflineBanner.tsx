import { useEffect, useState, useSyncExternalStore } from 'react'
import { Icon } from '../ui/Icon'
import { networkStatus } from '../../lib/errors/networkStatus'
import { appPath } from '../../lib/appPath'
import { bannerMessage } from './bannerMessage'
import { useSavedCopyAt } from '../../lib/offline/savedCopy'

/**
 * The one strip at the top that tells the truth about the connection . Mounted once in AppShell.
 *   - Offline (navigator.onLine + the online/offline events): says so, and from when the saved copy is when one is on screen (lib/offline).
 *     Nothing is queued for later: save buttons are unavailable.
 *   - Saved copy on screen while a connection is there (or claims to be): "Getting the latest", with the copy's time.
 *   - Sign-in ended: the token could not be renewed. The page stays as it is; "Sign in again" opens the login page in a new tab so nothing typed is lost.
 *   - Slow: a request has been waiting a few seconds ("Still trying"); it gives up and says so after its time limit (src/lib/errors/fetchTimeout.ts).
 */
export function OfflineBanner({
  keepRegion = false,
  inSheet = false,
}: {
  /** The trip's frame and sheets: the live region stays while there is nothing to say. */
  keepRegion?: boolean
  /** The banner of a sheet. Every other one is a page's, and is hidden while a sheet is open (index.css): one banner at a time. */
  inSheet?: boolean
} = {}) {
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine)
  const net = useSyncExternalStore(networkStatus.subscribe, networkStatus.getSnapshot, networkStatus.getSnapshot)

  const savedAt = useSavedCopyAt()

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

  const text = bannerMessage({ offline: isOffline, sessionEnded: net.sessionEnded, slow: net.slow, savedAt })
  if (!text && !keepRegion) return null
  const showSignIn = !isOffline && net.sessionEnded

  // The region is always there and its words change: one that arrives already filled may never be read out. Empty, it carries no role, so it is
  // not one more "status" on every screen and sheet.
  return (
    <div aria-live="polite" role={text ? 'status' : undefined} data-page-banner={inSheet ? undefined : ''}>
      {text && (
        <div className="flex items-center gap-3 bg-[var(--surface-warn-soft)] px-4 py-2 text-meta text-[var(--text-warn)]">
          <Icon name={isOffline ? 'offline' : 'warning'} size={20} />
          <span className="flex-1 text-pretty">{text}</span>
          {showSignIn && (
            <a
              href={appPath('login')}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center px-2 font-semibold underline underline-offset-2"
            >
              Sign in again
            </a>
          )}
        </div>
      )}
    </div>
  )
}
