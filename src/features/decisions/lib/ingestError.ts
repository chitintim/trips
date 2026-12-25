/**
 * The reason an `ingest` call failed, in the function's own plain words ("Couldn't read that page", "You've reached today's limit...").
 * supabase-js hides the function's JSON body inside `error.context` (a Response) for any non-2xx status; this reads it back.
 * Returns null when there is nothing safe to show (then the sheet keeps its general sentence).
 */
import { writtenForPeople } from '../../../lib/errors/friendlyError'

const MAX_REASON_LENGTH = 200

function clean(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length <= MAX_REASON_LENGTH && writtenForPeople(t) ? t : null
}

export async function ingestFailureReason(error: unknown): Promise<string | null> {
  if (!error || typeof error !== 'object') return null
  const context = (error as { context?: unknown }).context
  if (typeof Response !== 'undefined' && context instanceof Response) {
    try {
      const body = (await context.clone().json()) as { message?: unknown; error?: unknown } | null
      return clean(body?.message) ?? clean(body?.error)
    } catch {
      return null
    }
  }
  // An Error thrown from the function's own `success: false` body (see PasteALinkSheet): its message IS the function's sentence.
  const name = (error as { name?: unknown }).name
  if (name === 'Error') return clean((error as { message?: unknown }).message)
  return null
}
