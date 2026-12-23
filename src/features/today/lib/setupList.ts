import type { Trip } from '../../../types'

/** Whether Today shows "Set up the trip". While it does, Organising leaves out the rows it covers (invite, first question). P10 builds it; until then never. */
export function useSetupListShown(_trip: Trip): boolean {
  return false
}
