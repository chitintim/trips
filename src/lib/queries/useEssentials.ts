/** Trip essentials: door code, Wi-Fi, a phone number. Stub until P15: nothing is available, so nothing is drawn. */
export type EssentialKind = 'wifi' | 'door' | 'contact' | 'other'

export interface Essential {
  id: string
  kind: EssentialKind
  label: string
  value: string
}
export type EssentialInput = Omit<Essential, 'id'> & { id?: string }

export interface UseEssentialsResult {
  /** False while the database does not have them (or the person may not see them). Draw nothing then. */
  available: boolean
  items: Essential[]
  /** Organisers only. */
  save: (input: EssentialInput) => Promise<void>
  remove: (id: string) => Promise<void>
}

const notYet = () => Promise.reject(new Error("This isn't switched on yet."))

export function useEssentials(_tripId: string | undefined): UseEssentialsResult {
  return { available: false, items: [], save: notYet, remove: notYet }
}
