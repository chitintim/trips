/**
 * What each email switch stops, in one place: the profile and the public "stop these emails" page say the same.
 * One switch until the server has two (`useEmailChoices().split`).
 */
export const EMAIL_WORDS = {
  all: 'All emails from Trips',
  allDetail: 'Off also stops these: somebody says they paid you, a receipt to fill in, a place offered to you. Sign-in emails always come.',
  reminders: 'Reminders',
  remindersDetail: 'One email a day at most, about 08:00. Messages from organisers come in it.',
  personal: 'My money and my place',
  personalDetail: 'Somebody paid you, a receipt to fill in, a place offered to you.',
  personalOff: 'You could miss a place, or be given a share of what nobody claimed.',
} as const
