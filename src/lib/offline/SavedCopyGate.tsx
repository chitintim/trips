import type { ReactNode } from 'react'

export interface SavedCopyGateProps {
  /** Which page it stands in front of. */
  page: 'trip' | 'list'
  children: ReactNode
}

/** Stands in front of a trip (and of Your trips) and puts the copy saved on this device in place when there is no signal. Until P1 builds it: a pass-through. */
export function SavedCopyGate({ children }: SavedCopyGateProps) {
  return <>{children}</>
}
