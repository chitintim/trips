/**
 * Whether the last step of the fourth database batch (20261224190000, the `users` column lockdown) has been applied. The screens that say who can see your address
 * say what is true on the day: turn this to true in a one-line release AFTER that step, never before.
 */
export const CONTACTS_LOCKED: boolean = false
