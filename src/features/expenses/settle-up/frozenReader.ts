/** Who is reading a frozen trip, for "The amounts have changed since they were frozen" (141 M106, M107): who froze is asked, else who organises. */
import type { FrozenReader } from '../../../lib/cost/moneyEquation'

export function frozenReader(input: { frozenBy: string | null | undefined; viewerId: string | undefined; canManage: boolean; organiserIds: string[]; nameOf: (id: string) => string | undefined }): FrozenReader {
  const { frozenBy, viewerId, canManage, organiserIds, nameOf } = input
  const by = frozenBy ? nameOf(frozenBy) : undefined
  const names = by ? [by] : organiserIds.filter((id) => id !== viewerId).map(nameOf).filter((n): n is string => !!n)
  const ask = names.length === 0 ? null : names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
  return { organiser: canManage, byViewer: !!frozenBy && frozenBy === viewerId, ask }
}
