/**
 * STUB (contract of wave 2; W4 builds it). What an organiser may know about the people on a trip beyond their names, from the functions of
 * 20261224130000. `available` is false for everybody else, while it loads, and on a database without them: then nothing is drawn and nothing is an error.
 */
export interface UseTripEmailsResult {
  available: boolean
  /** The person's address, or null: not joined yet, left, or not known. */
  emailOf: (userId: string) => string | null
  /** False = put on the trip by somebody and has not used the link or said they may come: no emails, no contact details. True while unknown. */
  hasJoined: (userId: string) => boolean
}

/** `get_trip_emails`: organisers of the trip and site admins. */
export function useTripEmails(_tripId: string | undefined): UseTripEmailsResult {
  return { available: false, emailOf: () => null, hasJoined: () => true }
}

export interface UseUnplacedResult {
  available: boolean
  /** Going, but they took the place themselves after the trip had closed: no codes, booking files or payment details until an organiser gives it. */
  ids: readonly string[]
  /** `grant_trip_place`; organisers only. Rejects with a message to show. */
  give: (userId: string) => Promise<void>
}

/** `get_unplaced_people`: organisers see everybody, other people only themselves. */
export function useUnplacedPeople(_tripId: string | undefined): UseUnplacedResult {
  return { available: false, ids: [], give: () => Promise.reject(new Error("This isn't switched on yet.")) }
}
