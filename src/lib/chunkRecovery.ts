/**
 * A screen's code is fetched when it is first opened. When that fails there are two different causes, and they want opposite answers:
 *   - the app was deployed again and the old file is gone: reload, to get the new page;
 *   - the phone is offline (or the connection is not really there): do NOT reload, which would swap the running app, its loaded data and anything
 *     typed for the browser's own "no internet" page. Say so, and reload when the connection is back.
 * The error messages are the same in both cases, so ask the server for the page itself.
 */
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

const CHUNK_RELOAD_KEY = 'chunk-reload-attempted'

/**
 * Reload once to pick up a new deploy, only when the server answers. A sessionStorage flag stops a loop when the deploy is still broken after the
 * reload; it re-arms after a minute (main.tsx), so a tab left open across a later deploy still heals.
 */
export async function reloadForNewVersion(reload: () => void = () => window.location.reload(), probe: () => Promise<boolean> = isSiteReachable): Promise<void> {
  if (sessionStorage.getItem(CHUNK_RELOAD_KEY)) return
  if (!(await probe()) || sessionStorage.getItem(CHUNK_RELOAD_KEY)) return
  sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
  reload()
}

export function rearmChunkReload(): void {
  sessionStorage.removeItem(CHUNK_RELOAD_KEY)
}
