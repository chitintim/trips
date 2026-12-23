/** Asks public/sw.js to keep this build's files, so that the app opens with no signal. */
import { APP_BUILD } from '../appVersion'

export const KEEP_APP_AFTER_MS = 5_000

export function keepAppWhenIdle(delay: number = KEEP_APP_AFTER_MS): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const timer = setTimeout(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (!navigator.onLine || saveData) return
    void navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: 'KEEP_APP', build: APP_BUILD })).catch(() => {})
  }, delay)
  return () => clearTimeout(timer)
}
