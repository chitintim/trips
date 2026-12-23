/** A new plain expense that got no answer from the network: said within 12 seconds, so that it can be kept on the phone. */
import { FxLookupError } from '../../../lib/fx/resolveExpenseFxFields'
import { CANNOT_CHECK } from './freshReceipt'

export const ANSWER_WITHIN_MS = 12_000

class NoAnswer extends Error {
  constructor() {
    super('No answer from the server. Check your connection.')
  }
}

export function answerWithin<T>(work: Promise<T>, ms: number = ANSWER_WITHIN_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new NoAnswer()), ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** A refusal is an answer (it carries the database's hint or code); a dead connection is not. An exchange rate that could not be fetched counts as none. */
export function isNoAnswer(err: unknown): boolean {
  if (err instanceof NoAnswer || err instanceof FxLookupError) return true
  const e = err as { message?: string; hint?: string; code?: string } | null
  if (!e?.message || e.hint || e.code) return false
  return e.message === CANNOT_CHECK || /failed to fetch|load failed|networkerror|network request failed|fetch failed|timed? ?out|aborted/i.test(e.message)
}
