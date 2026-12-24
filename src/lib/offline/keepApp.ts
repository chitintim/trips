/**
 * Asks public/sw.js to keep this build's files, so that the app opens with no signal. One message is not enough: it can reach a worker that is
 * being stopped, or a worker can be stopped half way. So the page asks again until the worker answers that this build is complete.
 */
import { appPath } from '../appPath'
import { APP_BUILD } from '../appVersion'

/** After opening; and again whenever the page is shown again or the signal returns. */
export const KEEP_APP_ASKS_AFTER_MS: readonly number[] = [5_000, 15_000, 60_000]

export function keepAppWhenIdle(delays: readonly number[] = KEEP_APP_ASKS_AFTER_MS): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  let over = false
  const ports: MessagePort[] = []

  const ask = () => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (over || !navigator.onLine || saveData || document.visibilityState === 'hidden') return
    void navigator.serviceWorker.ready
      .then((reg) => {
        if (over || !reg.active) return
        const channel = new MessageChannel()
        channel.port1.onmessage = (event: MessageEvent<{ build?: string; complete?: boolean; off?: boolean }>) => {
          if (event.data?.build === APP_BUILD && (event.data.complete || event.data.off)) stop()
        }
        ports.push(channel.port1)
        reg.active.postMessage({ type: 'KEEP_APP', build: APP_BUILD }, [channel.port2])
      })
      .catch(() => {})
  }

  const timers = delays.map((delay) => setTimeout(ask, delay))
  const stop = () => {
    over = true
    timers.forEach(clearTimeout)
    ports.forEach((port) => port.close())
    document.removeEventListener('visibilitychange', ask)
    window.removeEventListener('online', ask)
  }
  document.addEventListener('visibilitychange', ask)
  window.addEventListener('online', ask)
  return stop
}

/** Whether a complete copy of the app is on this phone. */
export async function appIsKept(): Promise<boolean> {
  if (typeof caches === 'undefined') return false
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith('trips-app-') && (await caches.match(appPath('index.html'), { cacheName: name, ignoreVary: true }))) return true
    }
  } catch {
    /* Cache Storage unavailable: nothing is kept */
  }
  return false
}
