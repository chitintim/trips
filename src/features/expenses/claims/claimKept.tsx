/** What happens to picks that are not saved yet: which come back from the phone, and what a line says when somebody else got there first. */

/** The kept picks that still make sense: for an item still on the receipt and different from what the server has. */
export function keptPicks(picks: Record<string, number> | undefined, lineIds: string[], saved: Record<string, number>): { picks: Record<string, number>; dropped: boolean } {
  const out: Record<string, number> = {}
  let dropped = false
  for (const [id, qty] of Object.entries(picks ?? {})) {
    if (!lineIds.includes(id)) dropped = true
    else if (Number.isFinite(qty) && qty >= 0 && qty !== (saved[id] ?? 0)) out[id] = qty
  }
  return { picks: out, dropped }
}

/** "Marcus and Alexander picked this. If that's not right, Marcus can change it." `payerName` is "You" when the viewer paid. */
export function claimedByLine(names: string[], payerName: string): string {
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
  return `${list} picked this. If that's not right, ${payerName === 'You' ? 'you' : payerName} can change it.`
}

/** Under an unsaved pick that can no longer be saved as it is. Draws nothing while it still can. */
export function OverTaken({ closed, mine, free }: { closed: boolean; mine: number; free: number }) {
  const short = mine > free + 0.005
  if (!closed && !short) return null
  const text = closed
    ? 'Not saved: this receipt has been closed. Your pick is still on this phone.'
    : free >= 0.995
      ? `Not saved: somebody picked some of this just before you, and there's only ${Math.floor(free + 0.005)} left.`
      : 'Not saved: somebody picked this just before you. Take yours off to save the rest.'
  return (
    <p className="text-meta font-semibold text-[var(--text-danger)]" role="alert">
      {text}
    </p>
  )
}
