/**
 * delete-account: the order of operations, kept apart from index.ts so it can be tested with a mocked admin client.
 *
 *   1. begin_account_deletion     checks, and records that a deletion has started BEFORE anything is removed (account_deletions, visible to the site admin).
 *   2. delete_account             the database anonymises in ONE transaction and re-checks every precondition. If it refuses or fails, STOP: nothing was removed.
 *   3. the person's files         profile pictures, and receipt uploads that no expense or booking still points at.
 *   4. Auth SOFT delete           last: auth.admin.deleteUser(id, true) keeps the sign-in row (users_id_fkey stays satisfied), scrambles the address, clears the
 *                                 password and ends every session.
 *
 * Every step can be repeated. A failure after step 2 is recorded against the step it stopped at; the person presses delete again, or the site admin presses
 * "Finish" (resume_deletion), and the remaining steps run.
 */
import { HttpError, ValidationError } from '../_shared/errors.ts'

export const CONFIRM_PHRASE = 'delete my account'
export const PARTIAL_MESSAGE = 'Your details have been removed, but we could not finish closing your sign-in. Press delete again to finish.'
export const NOT_REMOVED_MESSAGE = "We couldn't delete the account just now. Nothing has been removed. Try again."
export const BLOCKED_MESSAGE = 'This account cannot be deleted yet.'

export interface Blocker {
  kind: string
  trip_id?: string
  trip_name?: string
  amount_minor?: number
  currency?: string
  archived?: boolean
}

export interface RunResult {
  ok: boolean
  blockers?: Blocker[]
  already?: boolean
  kept_receipts?: string[]
}

export type Step = 'data' | 'files' | 'sign_in'

export interface DeleteDeps {
  isAdmin(userId: string): Promise<boolean>
  begin(target: string, actor: string): Promise<RunResult>
  runDelete(target: string, actor: string): Promise<RunResult>
  note(target: string, step: Step, ok: boolean): Promise<void>
  /** Has this account's data already been removed (an unfinished deletion past the point of no return)? */
  dataRemoved(target: string): Promise<boolean>
  /** Names of the files directly inside `folder` of a storage bucket. */
  listFiles(bucket: string, folder: string): Promise<string[]>
  removeFiles(bucket: string, paths: string[]): Promise<void>
  /** Auth's soft delete. An account that is already gone is success. */
  closeSignIn(userId: string): Promise<void>
}

export type Outcome =
  | { status: 200; body: { success: true; already: boolean; files_removed: number } }
  | { status: 409; body: { success: false; error: string; blockers: Blocker[] } }
  | { status: 502; body: { success: false; error: string; code: 'not_started' | 'partial' } }

export type Action = 'delete_me' | 'remove_test_account' | 'resume_deletion'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Who is to be deleted. A person can only name themself; naming someone else needs one of the admin actions. */
export function parseRequest(body: unknown, callerId: string): { action: Action; target: string } {
  const b = (body && typeof body === 'object' ? body : {}) as { action?: unknown; userId?: unknown; confirm?: unknown }
  if (typeof b.confirm !== 'string' || b.confirm.trim().toLowerCase() !== CONFIRM_PHRASE) {
    throw new ValidationError(`Type "${CONFIRM_PHRASE}" to confirm.`)
  }
  if (b.action === 'delete_me') return { action: 'delete_me', target: callerId }
  if (b.action === 'remove_test_account' || b.action === 'resume_deletion') {
    if (typeof b.userId !== 'string' || !UUID.test(b.userId) || b.userId === callerId) throw new ValidationError('Choose an account.')
    return { action: b.action, target: b.userId }
  }
  throw new ValidationError("That request couldn't be read.")
}

/** A receipt stays when a stored value (a path or a full URL, possibly with a query) ends with its path. */
export function filesToRemove(folder: string, names: string[], kept: string[]): string[] {
  const keptPaths = kept.map((k) => k.split('?')[0])
  return names.map((n) => `${folder}/${n}`).filter((path) => !keptPaths.some((k) => k === path || k.endsWith(`/${path}`)))
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The record is for people to see; failing to write it must not change what happens to the account. */
async function note(deps: DeleteDeps, target: string, step: Step, ok: boolean): Promise<void> {
  try {
    await deps.note(target, step, ok)
  } catch (e) {
    console.error('[delete-account] could not record the step:', step, message(e))
  }
}

export async function handleDeletion(deps: DeleteDeps, callerId: string, body: unknown): Promise<Outcome> {
  const { action, target } = parseRequest(body, callerId)
  if (action !== 'delete_me' && !(await deps.isAdmin(callerId))) throw new HttpError('Site admin required', 403)
  // an admin only ever FINISHES someone else's deletion; before anything is removed it is still that person's to decide
  if (action === 'resume_deletion' && !(await deps.dataRemoved(target))) {
    throw new HttpError('Nothing has been removed from that account, so there is nothing to finish. The person can delete it again from their profile.', 409)
  }

  const refused = (r: RunResult): Outcome => ({ status: 409, body: { success: false, error: BLOCKED_MESSAGE, blockers: r.blockers ?? [] } })

  const begun = await deps.begin(target, callerId)
  if (!begun.ok) return refused(begun)

  let result: RunResult
  try {
    result = await deps.runDelete(target, callerId)
  } catch (e) {
    console.error('[delete-account] the database step failed:', message(e))
    await note(deps, target, 'data', false)
    return { status: 502, body: { success: false, error: NOT_REMOVED_MESSAGE, code: 'not_started' } }
  }
  // refused between the two calls (something was added): nothing was removed, and the next attempt's begin clears the record
  if (!result.ok) {
    await note(deps, target, 'data', false)
    return refused(result)
  }

  let removed = 0
  let step: Step = 'files'
  try {
    const avatars = filesToRemove(target, await deps.listFiles('avatars', target), [])
    if (avatars.length) await deps.removeFiles('avatars', avatars)
    const receipts = filesToRemove(target, await deps.listFiles('receipts', target), result.kept_receipts ?? [])
    if (receipts.length) await deps.removeFiles('receipts', receipts)
    removed = avatars.length + receipts.length
    await note(deps, target, 'files', true)
    step = 'sign_in'
    await deps.closeSignIn(target)
  } catch (e) {
    console.error(`[delete-account] unfinished at ${step}:`, message(e))
    await note(deps, target, step, false)
    return { status: 502, body: { success: false, error: PARTIAL_MESSAGE, code: 'partial' } }
  }
  await note(deps, target, 'sign_in', true)
  return { status: 200, body: { success: true, already: !!result.already, files_removed: removed } }
}
