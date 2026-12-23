/**
 * A deleted account keeps its row so money history stays: named "Deleted member", with a placeholder address nobody can have
 * (20261223120000 sets it, 20261223145000 stops a person typing one). Records that already hold such a person still show them;
 * nothing NEW offers them: no new share, payment, to-do, plan or question.
 */
export const DELETED_EMAIL_DOMAIN = '@deleted.invalid'

/** A person as a query may hand them over: `deleted_at` is what the app may read of anybody; the address is only there in older reads. */
export interface MaybeDeleted {
  deleted_at?: string | null
  email?: string | null
}

export function isDeletedMember(person: { user?: MaybeDeleted | null } | null | undefined): boolean {
  return !!person?.user?.deleted_at || !!person?.user?.email?.endsWith(DELETED_EMAIL_DOMAIN)
}

/** The people a picker may offer. `keep` = those already on the record being edited, who stay selectable (and removable). */
export function offerable<T extends { user_id: string; user?: MaybeDeleted | null }>(people: T[], keep: ReadonlyArray<string | null | undefined> = []): T[] {
  return people.filter((p) => !isDeletedMember(p) || keep.includes(p.user_id))
}
