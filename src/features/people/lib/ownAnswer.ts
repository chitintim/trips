/**
 * Has this person answered for themselves? Then only they can change it (set_reply_for refuses: they_said_yes, they_said_no, they_answered). A reply on their
 * row with nobody named as having written it down is their own. An answer they gave before a reset, or before being removed and added back, cannot be seen
 * here: the database refuses that one and says so.
 */
export function answeredThemselves(person: { confirmation_status?: string | null; reply_set_by?: string | null }): boolean {
  return !!person.confirmation_status && person.confirmation_status !== 'pending' && !person.reply_set_by
}

export const ONLY_THEY = 'so only they can change it.'
