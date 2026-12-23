/**
 * The saved copy's IndexedDB: one store, one record per person and trip (and one for their list of trips).
 *
 * iOS facts this is written for:
 *   - Safari in a tab deletes EVERYTHING a site stored after 7 days of Safari use without a visit, the sign-in included;
 *   - the Home Screen app has its OWN storage, so it must be signed in and opened once with signal before it can work without;
 *   - opening IndexedDB can hang after the app was in the background: give up after 2 seconds and carry on without it.
 * The copy is a convenience, never the source of truth: every failure here is silent.
 */
export const DB_NAME = 'trips-saved'
const STORE = 'copies'
export const OPEN_TIMEOUT_MS = 2_000

function within<T>(promise: Promise<T>, fallback: T, ms = OPEN_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (v) => { clearTimeout(timer); resolve(v) },
      () => { clearTimeout(timer); resolve(fallback) },
    )
  })
}

function openDb(): Promise<IDBDatabase | null> {
  let gaveUp = false
  const opening = new Promise<IDBDatabase | null>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => {
      const db = request.result
      // Signing out in another tab deletes the database: never stand in its way.
      db.onversionchange = () => db.close()
      if (gaveUp) db.close()
      resolve(gaveUp ? null : db)
    }
    request.onerror = () => reject(request.error)
  })
  return within(opening, null).then((db) => {
    if (!db) gaveUp = true
    return db
  })
}

async function run<T>(mode: IDBTransactionMode, fallback: T, work: (store: IDBObjectStore) => IDBRequest | null): Promise<T> {
  try {
    const db = await openDb()
    if (!db) return fallback
    try {
      return await within(
        new Promise<T>((resolve, reject) => {
          const tx = db.transaction(STORE, mode)
          const request = work(tx.objectStore(STORE))
          tx.oncomplete = () => resolve((request?.result ?? fallback) as T)
          tx.onerror = () => reject(tx.error)
          tx.onabort = () => reject(tx.error)
        }),
        fallback,
      )
    } finally {
      db.close()
    }
  } catch {
    return fallback
  }
}

export const dbGet = <T>(key: string) => run<T | null>('readonly', null, (s) => s.get(key))
export const dbKeys = () => run<IDBValidKey[]>('readonly', [], (s) => s.getAllKeys())
export const dbPut = (key: string, value: unknown) => run<unknown>('readwrite', false, (s) => s.put(value, key)).then((r) => r !== false)
export const dbDelete = (key: string) => run<unknown>('readwrite', null, (s) => { s.delete(key); return null })

/** Everything, database and all. */
export async function dbDestroy(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  await run('readwrite', null, (s) => { s.clear(); return null })
  await within(
    new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(DB_NAME)
      request.onsuccess = request.onerror = request.onblocked = () => resolve()
    }),
    undefined,
  )
}
