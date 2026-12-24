/**
 * What each email switch stops, in one place: the profile and the public "stop these emails" page say the same.
 * One switch until the server has two (`useEmailChoices().split`).
 */
export const EMAIL_WORDS = {
  all: 'All emails from Trips',
  allDetail: "Without these you won't hear when somebody sends you money, when there's a receipt to look at, or when you're offered a place. Sign-in emails always come.",
  reminders: 'Reminders',
  remindersDetail: 'One email a day at most, about 08:00. Messages from organisers come in it.',
  personal: 'My money and my place',
  personalDetail: "When somebody sends you money, when there's a receipt to look at, and when you're offered a place.",
  personalOff: 'With these off, look in the app now and then: a place offer runs out after two days.',
} as const
