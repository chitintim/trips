import { useSyncExternalStore } from 'react'
import { useOnline } from './useOnline'
import { networkStatus } from './errors/networkStatus'

export type CannotWrite = { why: 'offline' | 'signed-out'; text: string }

const OFFLINE: CannotWrite = { why: 'offline', text: 'Needs signal' }
const SIGNED_OUT: CannotWrite = { why: 'signed-out', text: 'Sign in again first.' }

const read = () => networkStatus.getSnapshot().sessionEnded

/** Why nothing can be saved right now, or null. Nothing is queued, so whatever saves is drawn blocked with these words (142, 2). */
export function useCanWrite(): CannotWrite | null {
  const online = useOnline()
  const ended = useSyncExternalStore(networkStatus.subscribe, read, read)
  if (!online) return OFFLINE
  return ended ? SIGNED_OUT : null
}
