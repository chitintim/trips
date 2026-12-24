/** What cannot work now, or must be put right somewhere else (142, 2). Fixable on this screen is `missing`, not this. */
export interface Blocked {
  /** The reason, in words: "Needs signal". */
  text: string
  /** The way to the cure, when it is somewhere else: "Open Settle up". */
  action?: { label: string; onClick: () => void }
}

/** The one look of a blocked (or `disabled`) control: flat and grey, never faded, no teal or red. */
export const BLOCKED_LOOK = 'border border-[var(--border-default)] bg-[var(--surface-sunken)] text-[var(--text-secondary)] cursor-not-allowed'
/** The same, for a control that only has `disabled`. */
export const DISABLED_LOOK =
  'disabled:cursor-not-allowed disabled:border disabled:border-[var(--border-default)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--text-secondary)]'
