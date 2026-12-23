/** "Sam is no longer on this trip and is left out." Said wherever somebody who has left is still ticked. */
export function LeftTripNote({ names, then }: { names: string[]; then: string }) {
  if (names.length === 0) return null
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return (
    <p role="status" className="text-meta text-[var(--text-secondary)]">
      {who} {names.length === 1 ? 'is' : 'are'} no longer on this trip {then}
    </p>
  )
}
