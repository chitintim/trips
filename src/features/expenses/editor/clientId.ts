/**
 * A fresh id for an expense that is about to be created. The id is chosen BY THE APP (not the database), so the same save sent twice (a double tap, a retry
 * after a dropped connection, closing and reopening the form) can only ever make ONE expense: `save_expense` answers the repeat with `replayed`.
 */
export function newExpenseClientId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  // very old browsers: an RFC 4122 v4 shape from Math.random (an id for de-duplication, not a secret)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
