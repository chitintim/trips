/**
 * Fresh data when a screen comes back, and when another tab changed something.
 *
 *  1. Coming back: returning to a tab (or a phone app back from the background, or the page restored from the back/forward cache) after
 *     `minAwayMs` refetches every query that is on screen, whatever its staleTime. The same when the connection returns. Without this a tab
 *     left open beside the first one, or a phone unlocked an hour later, kept showing what it had loaded then.
 *  2. Two tabs side by side: when a save succeeds in one tab it tells the others (BroadcastChannel, same browser only), which refetch what
 *     they show. No server round trip beyond the refetch itself.
 *
 * TanStack's own focus handling only listens to `visibilitychange`; clicking from one visible window to another never fires that, so
 * `focus` is added to it too.
 */
import { focusManager, type QueryClient } from '@tanstack/react-query'

export const MIN_AWAY_MS = 15_000
export const CHANNEL_NAME = 'trips-cache-sync'
export const BROADCAST_DEBOUNCE_MS = 400

export interface RefreshDeps {
  win?: Window
  doc?: Document
  now?: () => number
  minAwayMs?: number
  /** Test seam: a BroadcastChannel constructor, or null to skip cross-tab sync. */
  channelCtor?: (new (name: string) => BroadcastChannel) | null
}

/** True when a return after being away this long should refetch. */
export function shouldRefreshOnReturn(awayMs: number, minAwayMs: number = MIN_AWAY_MS): boolean {
  return awayMs >= minAwayMs
}

function refetchOnScreen(queryClient: QueryClient) {
  // A save in flight owns its screen's data (optimistic updates); the refetch it triggers itself lands right after.
  if (queryClient.isMutating() > 0) return
  void queryClient.invalidateQueries({ refetchType: 'active' })
}

/** Installs the listeners; returns a function that removes them. */
export function installRefreshOnReturn(queryClient: QueryClient, deps: RefreshDeps = {}): () => void {
  const win = deps.win ?? window
  const doc = deps.doc ?? document
  const now = deps.now ?? Date.now
  const minAway = deps.minAwayMs ?? MIN_AWAY_MS
  let leftAt: number | null = doc.visibilityState === 'hidden' ? now() : null

  const onHide = () => { leftAt = now() }
  const onReturn = () => {
    const away = leftAt === null ? 0 : now() - leftAt
    leftAt = null
    if (shouldRefreshOnReturn(away, minAway)) refetchOnScreen(queryClient)
  }
  const onVisibility = () => (doc.visibilityState === 'hidden' ? onHide() : onReturn())
  const onBlur = () => { if (leftAt === null) leftAt = now() }
  const onFocus = () => { onReturn(); focusManager.setFocused(true) }
  // A page restored from the back/forward cache was frozen for an unknown time: always refresh.
  const onPageShow = (e: Event) => { if ((e as PageTransitionEvent).persisted) { leftAt = null; refetchOnScreen(queryClient) } }
  const onOnline = () => refetchOnScreen(queryClient)

  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('blur', onBlur)
  win.addEventListener('focus', onFocus)
  win.addEventListener('pageshow', onPageShow)
  win.addEventListener('online', onOnline)

  let channel: BroadcastChannel | null = null
  let unsubscribeMutations: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const Ctor = deps.channelCtor === undefined ? (typeof BroadcastChannel !== 'undefined' ? BroadcastChannel : null) : deps.channelCtor
  if (Ctor) {
    try {
      channel = new Ctor(CHANNEL_NAME)
      channel.onmessage = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => { timer = null; refetchOnScreen(queryClient) }, BROADCAST_DEBOUNCE_MS)
      }
      unsubscribeMutations = queryClient.getMutationCache().subscribe((event) => {
        if (event.type === 'updated' && event.action.type === 'success') {
          try { channel?.postMessage({ at: now() }) } catch { /* channel closed */ }
        }
      })
    } catch {
      channel = null
    }
  }

  return () => {
    doc.removeEventListener('visibilitychange', onVisibility)
    win.removeEventListener('blur', onBlur)
    win.removeEventListener('focus', onFocus)
    win.removeEventListener('pageshow', onPageShow)
    win.removeEventListener('online', onOnline)
    unsubscribeMutations?.()
    if (timer) clearTimeout(timer)
    channel?.close()
  }
}
