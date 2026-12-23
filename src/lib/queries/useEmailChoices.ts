/** The person's two email switches. Stub until P14: `split` is false, so the one old switch is shown with words that say what it stops. */
export interface UseEmailChoicesResult {
  /** True once "about my money and my place" is its own switch. */
  split: boolean
  /** Payments said to be made to you, receipts to fill in, a place offered to you. */
  personal: boolean
  setPersonal: (on: boolean) => Promise<void>
}

export function useEmailChoices(_userId: string | undefined): UseEmailChoicesResult {
  return { split: false, personal: true, setPersonal: () => Promise.reject(new Error("This isn't switched on yet.")) }
}
