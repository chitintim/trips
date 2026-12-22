/**
 * A screen's code is fetched when it is first opened. When that fails there are two different causes, and they want opposite answers:
 *   - the app was deployed again and the old file is gone: reload, to get the new page;
 *   - the phone is offline (or the connection is not really there): do NOT reload, which would swap the running app, its loaded data and anything
 *     typed for the browser's own "no internet" page. Say so, and reload when the connection is back.
 * The error messages are the same in both cases, so ask the server for the page itself.
 */
import { hasUnfinishedWork } from './unfinishedWork'

const PROBE_TIMEOUT_MS = 5_000

export async function isSiteReachable(fetcher: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetcher(import.meta.env.BASE_URL, { method: 'HEAD', cache: 'no-store', signal: ctrl.signal })
    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

// ONE automatic refresh, whoever notices first. index.html's self-heal (a <script>/<link> of ours failed) and `vite:preloadError` (main.tsx) often
// fire for the same broken file, so both use these two marks: the window flag while a refresh is on its way, and the time of the last one, which
// stops a loop when the file is still broken afterwards. Keep the names in step with index.html.
const REFRESHED_AT_KEY = 'bundle-heal-at'
const REFRESH_WINDOW_MS = 120_000
type RefreshWindow = Window & {
  __tripsRefreshing?: boolean
  /** Read by index.html's self-heal. */
  __tripsBusy?: () => boolean
  /** index.html's "Reload" message (without reloading). */
  __tripsOfferReload?: () => void
}
if (typeof window !== 'undefined') (window as RefreshWindow).__tripsBusy = hasUnfinishedWork

function refreshUnderWayOrRecent(): boolean {
  if ((window as RefreshWindow).__tripsRefreshing) return true
  let at = 0
  try {
    at = Number(sessionStorage.getItem(REFRESHED_AT_KEY)) || 0
  } catch {
    return false
  }
  return at > 0 && Date.now() - at < REFRESH_WINDOW_MS
}

/** Reload once to pick up a new deploy, only when the server answers. It re-arms after a minute (main.tsx), so a tab left open across a later deploy still heals. */
export async function reloadForNewVersion(reload: () => void = () => window.location.reload(), probe: () => Promise<boolean> = isSiteReachable): Promise<void> {
  if (refreshUnderWayOrRecent()) return
  if (!(await probe()) || refreshUnderWayOrRecent()) return
  // A sheet or a half-filled form is open, or the time of this refresh cannot be noted (so nothing would stop a loop): offer it instead.
  if (hasUnfinishedWork() || !noteRefresh()) {
    ;(window as RefreshWindow).__tripsOfferReload?.()
    return
  }
  ;(window as RefreshWindow).__tripsRefreshing = true
  reload()
}

function noteRefresh(): boolean {
  try {
    sessionStorage.setItem(REFRESHED_AT_KEY, String(Date.now()))
    return Number(sessionStorage.getItem(REFRESHED_AT_KEY)) > 0
  } catch {
    return false
  }
}

export function rearmChunkReload(): void {
  ;(window as RefreshWindow).__tripsRefreshing = false
  try {
    sessionStorage.removeItem(REFRESHED_AT_KEY)
  } catch {
    /* blocked storage */
  }
}
