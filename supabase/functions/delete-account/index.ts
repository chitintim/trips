// delete-account: a signed-in person deletes their own account, or the site admin removes a test account.
//
// The database does the anonymising (delete_account, service role only, one transaction, preconditions re-checked there). This function exists because the
// sign-in account can only be removed through the Auth admin API, and uploaded files only through the Storage API. The service-role client is used for exactly
// those three things; WHO is acting comes from the caller's own token, never from the request. Order and failure handling: handler.ts.
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { handleCorsPreflight } from '../_shared/cors.ts'
import { errorResponse, jsonResponse } from '../_shared/errors.ts'
import { callerClient, requireUser, serviceClient } from '../_shared/supabaseClients.ts'
import { type DeleteDeps, handleDeletion, type RunResult } from './handler.ts'

const PAGE = 1000

function deps(admin: SupabaseClient, caller: SupabaseClient): DeleteDeps {
  return {
    async isAdmin(userId) {
      const { data, error } = await caller.rpc('is_admin', { p_user_id: userId })
      if (error) throw new Error(`is_admin: ${error.message}`)
      return data === true
    },
    async runDelete(target, actor) {
      const { data, error } = await admin.rpc('delete_account', { p_user: target, p_actor: actor })
      if (error) throw new Error(`delete_account: ${error.message}`)
      return data as RunResult
    },
    async listFiles(bucket, folder) {
      const names: string[] = []
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await admin.storage.from(bucket).list(folder, { limit: PAGE, offset })
        if (error) throw new Error(`list ${bucket}: ${error.message}`)
        names.push(...(data ?? []).filter((f) => f.id !== null).map((f) => f.name))
        if (!data || data.length < PAGE) return names
      }
    },
    async removeFiles(bucket, paths) {
      for (let i = 0; i < paths.length; i += 100) {
        const { error } = await admin.storage.from(bucket).remove(paths.slice(i, i + 100))
        if (error) throw new Error(`remove ${bucket}: ${error.message}`)
      }
    },
    async deleteAuthUser(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId)
      // already gone (a retry after a lost reply) is success
      if (error && error.status !== 404) throw new Error(`deleteUser: ${error.message}`)
    },
  }
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const caller = callerClient(req)
    const user = await requireUser(caller)
    const body = await req.json().catch(() => null)
    const out = await handleDeletion(deps(serviceClient(), caller), user.id, body)
    return jsonResponse(out.body, out.status)
  } catch (error) {
    return errorResponse(error)
  }
})
