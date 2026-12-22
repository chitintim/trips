import { supabase } from '../supabase'
import { assertRowsAffected, throwIfError } from './assertRowsAffected'

/**
 * Single-row writes that are safe to repeat (W2-E, the same idea as `save_expense`'s client id).
 *
 *   insertIdempotent   the row carries an `id` the form made when it opened. A second send of the same id hits the primary key (23505); that is treated as
 *                      "already saved", not as a failure, so a double tap or a retry after a dropped connection makes one row, not two or an error toast.
 *                      Any OTHER unique clash (a different constraint) is still an error.
 *   updateChecked      an update that must change a row; 0 rows (RLS refused it, or it is gone) is an error with a plain message.
 *   deleteChecked      the same for a delete.
 */

type DbError = { message?: string; code?: string; hint?: string; details?: string } | null

/** A 23505 on the PRIMARY KEY (the id the form made). The message names the constraint (`<table>_pkey`) and the detail says `Key (id)=(...)`. */
export function isPrimaryKeyClash(error: DbError): boolean {
  if (!error || error.code !== '23505') return false
  const text = `${error.message ?? ''} ${error.details ?? ''}`
  return /_pkey\b/.test(text) || /Key \(id\)=/.test(text)
}

export interface InsertResult<Row> {
  id: string
  /** True when the id already existed (the same save was sent before). */
  replayed: boolean
  /** The stored row, only when `returning: 'row'` was asked for. */
  row: Row | null
}

// supabase-js types its table names; these helpers are generic over them, hence the one cast at the boundary.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (name: string): any => supabase.from(name as never)

export async function insertIdempotent<Row = unknown>(
  tableName: string,
  row: { id: string } & Record<string, unknown>,
  opts: { returning?: 'id' | 'row' } = {}
): Promise<InsertResult<Row>> {
  if (opts.returning === 'row') {
    const { data, error } = await table(tableName).insert(row).select().single()
    if (!error) return { id: row.id, replayed: false, row: data as Row }
    if (isPrimaryKeyClash(error)) {
      const { data: existing, error: readError } = await table(tableName).select('*').eq('id', row.id).maybeSingle()
      throwIfError(readError)
      return { id: row.id, replayed: true, row: (existing as Row | null) ?? null }
    }
    throwIfError(error)
  }
  const { error } = await table(tableName).insert(row)
  if (!error) return { id: row.id, replayed: false, row: null }
  if (isPrimaryKeyClash(error)) return { id: row.id, replayed: true, row: null }
  throwIfError(error)
  return { id: row.id, replayed: false, row: null }
}

/** `UPDATE ... WHERE id = ... RETURNING id`: throws `message` when no row changed. */
export async function updateChecked(tableName: string, id: string, update: Record<string, unknown>, message: string): Promise<void> {
  const { data, error } = await table(tableName).update(update).eq('id', id).select('id')
  throwIfError(error)
  assertRowsAffected(data as Array<{ id: string }> | null, message)
}

/** `DELETE ... WHERE id = ... RETURNING id`: throws `message` when no row was removed. An id that was never saved (`optimistic-...`) is refused before it reaches the database. */
export async function deleteChecked(tableName: string, id: string, message: string): Promise<void> {
  if (isOptimisticId(id)) throw new Error('That is still being saved. Try again in a moment.')
  const { data, error } = await table(tableName).delete().eq('id', id).select('id')
  throwIfError(error)
  assertRowsAffected(data as Array<{ id: string }> | null, message)
}

/** Placeholder ids the app makes for rows that are not saved yet (`optimistic-<time>`). They are not uuids and must never be sent to the database. */
export function isOptimisticId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith('optimistic-')
}
