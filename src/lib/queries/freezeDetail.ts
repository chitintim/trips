/**
 * Under the organiser's "Freeze balances": who the freeze is holding up. Somebody who owes only because of money not yet confirmed (`heldPayers`) is
 * still counted as not settled, and is never said to have something to pay. The server's copy of the to-do engine words its own line (todos/copy).
 */
import { unblocksLabel } from '../todos/copy'

export function freezeDetail(owing: number, held: number): string {
  if (held === 0) return unblocksLabel(owing)
  const waiting = `${held === 1 ? 'has' : 'have'} a payment waiting to be confirmed`
  if (owing === 0) return `${held} ${held === 1 ? 'person' : 'people'} ${waiting}`
  return `${unblocksLabel(owing)}, ${held} ${waiting}`
}
