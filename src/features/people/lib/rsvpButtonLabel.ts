/** Label for the row that opens your reply to "Are you coming?": Reply until you have given one, then "Change my reply". */
export function rsvpButtonLabel(status: string | null | undefined): string {
  if (!status || status === 'pending') return 'Reply'
  return 'Change my reply'
}
