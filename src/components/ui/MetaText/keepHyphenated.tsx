import type { ReactNode } from 'react'

/** Longer compounds may still break at their hyphen: kept whole they would run past a narrow screen. */
const LONGEST_KEPT = 18

/** "off-piste" stays on one line. The text itself is unchanged, so it still reads, searches and copies as it was. */
export function keepHyphenated(text: string): ReactNode {
  const pieces = text.split(/([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+)/u)
  if (pieces.length === 1) return text
  return pieces.map((piece, i) => (i % 2 === 1 && piece.length <= LONGEST_KEPT ? <span key={i} className="whitespace-nowrap">{piece}</span> : piece))
}
