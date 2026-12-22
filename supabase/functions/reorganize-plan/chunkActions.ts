// Splits the model's flat action list into proposals of at most `size` actions WITHOUT separating a new question from the actions that point at it.
// A `create_section` and every action whose section_id / to_section_id is `ref:<its idempotency_key>` stay together (the reviewer applies the question
// first and its key then resolves for the rest); everything else is packed in order, `size` at a time. A group that is longer than `size` is kept
// whole (the total is already capped, so this cannot grow without limit). The original order is kept inside every chunk, so a question is always
// applied before the actions that need it. Pure, so it is unit-tested.

const REF_PREFIX = 'ref:'

interface HasKeyAndType { type?: unknown; idempotency_key?: unknown }

/** The `ref:` keys an action points at (any string field that starts with `ref:`). */
function referencedKeys(action: object): string[] {
  const out: string[] = []
  for (const value of Object.values(action as Record<string, unknown>)) {
    if (typeof value === 'string' && value.startsWith(REF_PREFIX)) out.push(value.slice(REF_PREFIX.length))
  }
  return out
}

export function chunkActions<T extends HasKeyAndType>(actions: T[], size: number): T[][] {
  if (size < 1) throw new Error('chunk size must be at least 1')
  // Union each create_section with the actions that refer to it.
  const parent = actions.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] }
    return i
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
  const sectionIndexByKey = new Map<string, number>()
  actions.forEach((a, i) => {
    if (a.type === 'create_section' && typeof a.idempotency_key === 'string') sectionIndexByKey.set(a.idempotency_key, i)
  })
  actions.forEach((a, i) => {
    for (const key of referencedKeys(a)) {
      const target = sectionIndexByKey.get(key)
      if (target !== undefined && target !== i) union(i, target)
    }
  })

  // Groups in order of their first member.
  const groups = new Map<number, number[]>()
  actions.forEach((_, i) => {
    const root = find(i)
    const members = groups.get(root) ?? []
    members.push(i)
    groups.set(root, members)
  })
  const ordered = [...groups.values()].sort((a, b) => a[0] - b[0])

  const chunks: number[][] = []
  let current: number[] = []
  for (const group of ordered) {
    if (current.length > 0 && current.length + group.length > size) {
      chunks.push(current)
      current = []
    }
    current = current.concat(group)
  }
  if (current.length > 0) chunks.push(current)
  return chunks.map((indexes) => indexes.sort((a, b) => a - b).map((i) => actions[i]))
}
