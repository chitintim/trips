import { useSyncExternalStore } from 'react'

const subscribe = (changed: () => void) => {
  window.addEventListener('online', changed)
  window.addEventListener('offline', changed)
  return () => {
    window.removeEventListener('online', changed)
    window.removeEventListener('offline', changed)
  }
}
const read = () => typeof navigator === 'undefined' || navigator.onLine !== false

/** Whether the browser says there is a connection. Nothing is queued, so while there is none a write control is shown as unavailable. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, read, () => true)
}
