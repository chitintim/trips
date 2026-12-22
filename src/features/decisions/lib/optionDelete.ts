import { inScopeUserIds } from './autoDecide'
import type { InScopeCandidate } from '../../people/lib/inScopePeople'

/**
 * Who has picked an option, counting only people who still count (the one rule in autoDecide.ts): group-choice votes and own-choice
 * selections. Used to say what deleting the option would take with it. `participants` undefined (still loading) counts everyone.
 */
export function optionPickerIds(input: {
  optionId: string
  votes: ReadonlyArray<{ option_id: string; user_id: string }>
  selectionUserIds?: ReadonlyArray<string>
  participants: ReadonlyArray<InScopeCandidate> | undefined
}): string[] {
  const ids = new Set<string>()
  for (const v of input.votes) if (v.option_id === input.optionId) ids.add(v.user_id)
  for (const u of input.selectionUserIds ?? []) ids.add(u)
  if (!input.participants) return [...ids]
  const ok = inScopeUserIds(input.participants)
  return [...ids].filter((u) => ok.has(u))
}

/** The sentence under "Delete this option?" (plain words; the numbers are people, never ids). */
export function deleteOptionWarning(pickedBy: number): string {
  const taken =
    pickedBy <= 0
      ? 'Nobody has picked it yet.'
      : pickedBy === 1
        ? '1 person has picked it. Deleting it removes their answer for it.'
        : `${pickedBy} people have picked it. Deleting it removes their answers for it.`
  return `${taken} This can't be undone.`
}
