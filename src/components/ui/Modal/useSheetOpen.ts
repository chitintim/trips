import { useSyncExternalStore } from 'react'
import { openModalCount, subscribeModals } from './modalStack'

/**
 * True while any sheet or dialog is open. The floating banners outside the sheet are inert then (a tap would only close the sheet) and can
 * cover its Save button, so they step aside and come back when it closes.
 */
export function useSheetOpen(): boolean {
  return useSyncExternalStore(subscribeModals, () => openModalCount() > 0, () => false)
}
