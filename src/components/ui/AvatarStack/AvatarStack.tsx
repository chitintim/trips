import { UserAvatar } from '../Avatar'

export interface AvatarStackProps {
  people: ReadonlyArray<{ id: string; name: string; avatar?: unknown }>
  /** Faces before "+N". Default 4. */
  max?: number
}

/** Overlapping faces. Decoration: write the names or the number beside it. */
export function AvatarStack({ people, max = 4 }: AvatarStackProps) {
  const extra = people.length - max
  return (
    <span className="flex items-center" aria-hidden="true">
      {people.slice(0, max).map((p, i) => (
        <span key={p.id} className={`rounded-full ring-2 ring-[var(--surface-raised)] ${i ? '-ml-2' : ''}`}>
          <UserAvatar avatarData={p.avatar} size="sm" alt={p.name} />
        </span>
      ))}
      {extra > 0 && <span className="ml-1 text-meta text-[var(--text-muted)]">+{extra}</span>}
    </span>
  )
}
