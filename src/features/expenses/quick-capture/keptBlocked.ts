/** Why a kept expense cannot be added, said instead of an "Add" button. */
export const KEPT_BLOCKED = {
  frozen: 'Balances are frozen while people settle up, so this can’t be added now. It stays on this phone until you remove it.',
  archived: 'This trip is archived, so this can’t be added. It stays on this phone until you remove it.',
} as const
