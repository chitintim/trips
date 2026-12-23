/** An organiser writes down the reply somebody gave them in person or in the chat. Stub until P16: not available, so not offered. */
export type ReplyForSomeone = 'confirmed' | 'interested' | 'declined'

export interface UseSetReplyForResult {
  available: boolean
  /** Resolves the reply the database stored: a full trip turns "confirmed" into "waitlist". */
  setReply: (userId: string, reply: ReplyForSomeone, note?: string) => Promise<ReplyForSomeone | 'waitlist'>
}

export function useSetReplyFor(_tripId: string | undefined): UseSetReplyForResult {
  return { available: false, setReply: () => Promise.reject(new Error("This isn't switched on yet.")) }
}
