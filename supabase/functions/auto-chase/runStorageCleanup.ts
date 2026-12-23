// Removes the stored files of deleted trips (storage_cleanup_queue, filled by delete_trip): the database may not delete storage objects itself.
// The queue also holds booking files (replaced, removed, or never saved: queue_booking_file, queue_orphaned_booking_files).
// A file that an expense or a booking refers to is kept. Fail-soft; a file that will not go is retried up to MAX_ATTEMPTS runs.
import type { Db } from './types.ts'

export const MAX_ATTEMPTS = 24
export const BATCH = 100

export interface CleanupSummary {
  removed: number
  kept: number
  errors: number
}

interface QueueRow {
  id: string
  bucket: string
  path: string
  attempts: number
}

export async function runStorageCleanup(db: Db, now: Date): Promise<CleanupSummary> {
  const out: CleanupSummary = { removed: 0, kept: 0, errors: 0 }
  try {
    const { data, error } = await db.from('storage_cleanup_queue').select('id, bucket, path, attempts')
      .is('done_at', null).lt('attempts', MAX_ATTEMPTS).order('created_at').limit(BATCH)
    if (error || !Array.isArray(data)) return out // the migration is not applied yet
    for (const row of data as QueueRow[]) {
      const { data: used, error: usedError } = await db.from('expenses').select('id').eq('receipt_url', row.path).limit(1)
      if (usedError) { out.errors++; continue }
      let inUse = Array.isArray(used) && used.length > 0
      if (!inUse) {
        // a row queued before the file was put (back) on a booking must not remove it; if this cannot be read, nothing is removed
        const { data: booked, error: bookedError } = await db.from('bookings').select('id').eq('document_url', row.path).limit(1)
        if (bookedError) { out.errors++; continue }
        inUse = Array.isArray(booked) && booked.length > 0
      }
      const removed = inUse ? { error: null } : await db.storage.from(row.bucket).remove([row.path])
      if (removed.error) {
        out.errors++
        await db.from('storage_cleanup_queue').update({ attempts: row.attempts + 1 }).eq('id', row.id)
        continue
      }
      await db.from('storage_cleanup_queue').update({ done_at: now.toISOString() }).eq('id', row.id)
      if (inUse) out.kept++
      else out.removed++
    }
  } catch (e) {
    out.errors++
    console.warn('[auto-chase] file clean-up failed, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
  }
  return out
}
