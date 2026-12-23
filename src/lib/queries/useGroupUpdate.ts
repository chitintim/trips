/** "Put it in the next daily email" for organisers. Stub until P14: hand `emailGroup` to ShareMessageSheet as it is; null draws no choice. */
export type GroupUpdateKind = 'dates' | 'plan' | 'note' | 'other'

export function useGroupUpdate(_tripId: string | undefined, _kind: GroupUpdateKind): { emailGroup: { send: (message: string) => Promise<void> } | null } {
  return { emailGroup: null }
}
