/** The to-do count on the Today tab, shared by the bottom bar and the sidebar. */

/** "99+" from 100 up. */
export const countText = (n: number) => (n > 99 ? '99+' : String(n))

/** Its colours: red only when something is overdue. */
export const countTone = (overdue: boolean) =>
  overdue ? 'bg-[var(--danger)] text-[var(--on-danger)]' : 'bg-[var(--text-primary)] text-[var(--surface-bar)]'
