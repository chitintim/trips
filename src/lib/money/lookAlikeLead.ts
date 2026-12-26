/** "Two payments", "Three payments": how every title about look-alike payments begins, with the true number (147, after HP 3). */
import { countWord } from '../todos/copy'

export function lookAlikeLead(count: number): string {
  const word = countWord(Math.max(2, count))
  return `${word[0]!.toUpperCase()}${word.slice(1)} payments`
}

/** The size of the largest group, for a line that speaks of them all. */
export const largestGroup = (groups: ReadonlyArray<{ rows: ReadonlyArray<unknown> }>): number => Math.max(0, ...groups.map((g) => g.rows.length))
