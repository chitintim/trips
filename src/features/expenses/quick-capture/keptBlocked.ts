/** Why a kept expense cannot be added, said instead of an "Add" button. */
export const KEPT_BLOCKED = {
  frozen: 'Balances are frozen while people settle up, so this can’t be added now. It is on this phone only, not in the trip.',
  archived: 'This trip is archived, so this can’t be added. It is on this phone only, not in the trip.',
} as const
