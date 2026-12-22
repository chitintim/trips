/**
 * delete-account: the order of operations, kept apart from index.ts so it can be tested with a mocked admin client.
 *
 *   1. delete_account(person, actor)  the database anonymises in one transaction and re-checks every precondition. If it refuses or fails, STOP: nothing
 *                                     else is touched and the sign-in account is never deleted.
 *   2. the person's files             profile pictures, and receipt uploads that no expense or booking still points at. If this fails, STOP: the sign-in
 *                                     account stays, so pressing delete again finishes the job (step 1 answers "already").
 *   3. auth.admin.deleteUser          last. A failure here also leaves a retry that finishes.
 */
import { HttpError, ValidationError } from '../_shared/errors.ts'

export const CONFIRM_PHRASE = 'delete my account'
export const PARTIAL_MESSAGE = 'Your details have been removed, but we could not finish closing your sign-in. Press delete again to finish.'
export const BLOCKED_MESSAGE = 'This account cannot be deleted yet.'

export interface Blocker {
  kind: string
  trip_id?: string
  trip_name?: string
  amount_minor?: number
  currency?: string
}

export interface RunResult {
  ok: boolean
  blockers?: Blocker[]
  already?: boolean
  kept_receipts?: string[]
}

export interface DeleteDeps {
  isAdmin(userId: string): Promise<boolean>
  runDelete(target: string, actor: string): Promise<RunResult>
  /** Names of the files directly inside `folder` of a storage bucket. */
  listFiles(bucket: string, folder: string): Promise<string[]>
  removeFiles(bucket: string, paths: string[]): Promise<void>
  deleteAuthUser(userId: string): Promise<void>
}

export type Outcome =
  | { status: 200; body: { success: true; already: boolean; files_removed: number } }
  | { status: 409; body: { success: false; error: string; blockers: Blocker[] } }
  | { status: 502; body: { success: false; error: string; code: 'partial' } }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface DeleteRequest {
  target: string
}

/** Who is to be deleted. A person can only name themself; naming someone else needs the admin action. */
export function parseRequest(body: unknown, callerId: string): { action: 'delete_me' | 'remove_test_account'; target: string } {
  const b = (body && typeof body === 'object' ? body : {}) as { action?: unknown; userId?: unknown; confirm?: unknown }
  if (typeof b.confirm !== 'string' || b.confirm.trim().toLowerCase() !== CONFIRM_PHRASE) {
    throw new ValidationError(`Type "${CONFIRM_PHRASE}" to confirm.`)
  }
  if (b.action === 'delete_me') return { action: 'delete_me', target: callerId }
  if (b.action === 'remove_test_account') {
    if (typeof b.userId !== 'string' || !UUID.test(b.userId) || b.userId === callerId) throw new ValidationError('Choose a test account to remove.')
    return { action: 'remove_test_account', target: b.userId }
  }
  throw new ValidationError("That request couldn't be read.")
}

/** A receipt stays when a stored value (a path or a full URL, possibly with a query) ends with its path. */
export function filesToRemove(folder: string, names: string[], kept: string[]): string[] {
  const keptPaths = kept.map((k) => k.split('?')[0])
  return names.map((n) => `${folder}/${n}`).filter((path) => !keptPaths.some((k) => k === path || k.endsWith(`/${path}`)))
}

export async function handleDeletion(deps: DeleteDeps, callerId: string, body: unknown): Promise<Outcome> {
  const { action, target } = parseRequest(body, callerId)
  if (action === 'remove_test_account' && !(await deps.isAdmin(callerId))) throw new HttpError('Site admin required', 403)

  const result = await deps.runDelete(target, callerId)
  if (!result.ok) return { status: 409, body: { success: false, error: BLOCKED_MESSAGE, blockers: result.blockers ?? [] } }

  let removed = 0
  try {
    const avatars = filesToRemove(target, await deps.listFiles('avatars', target), [])
    if (avatars.length) await deps.removeFiles('avatars', avatars)
    const receipts = filesToRemove(target, await deps.listFiles('receipts', target), result.kept_receipts ?? [])
    if (receipts.length) await deps.removeFiles('receipts', receipts)
    removed = avatars.length + receipts.length
    await deps.deleteAuthUser(target)
  } catch (e) {
    console.error('[delete-account] unfinished after anonymising:', e instanceof Error ? e.message : String(e))
    return { status: 502, body: { success: false, error: PARTIAL_MESSAGE, code: 'partial' } }
  }
  return { status: 200, body: { success: true, already: !!result.already, files_removed: removed } }
}
