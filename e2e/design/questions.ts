/** The questions for the people who look (24 of the last round, then those of R11), and the screens whose pictures answer them. */
export interface Question {
  n: number
  q: string
  from: ReadonlyArray<{ id: string; profile?: 'iphone' | 'desktop' | 'large'; scheme?: 'light' | 'dark' }>
}

export const QUESTIONS: Question[] = [
  { n: 1, q: "You are Priya. How much do you owe, to whom, and may you pay now?", from: [{ id: 'money-settle-up--participant' }] },
  { n: 2, q: "You are Tom. Until when is the place yours?", from: [{ id: 'stand-offer-live--tom' }] },
  { n: 3, q: "Is what you see up to date?", from: [{ id: 'offline-saved-trip--participant' }] },
  { n: 4, q: "You are on the trip. What is on now, what is next, and where is the first?", from: [{ id: 'today-on-the-trip--participant' }] },
  { n: 5, q: "What is the address of where you are staying, and the code for the front door?", from: [{ id: 'good-to-have-day-7--participant' }] },
  { n: 6, q: "You are Priya. What is your part of the goggles?", from: [{ id: 'money-read-plain--participant' }] },
  { n: 7, q: "You are Olivia. How many are going, is there room, and by when must people reply?", from: [{ id: 'people-list--organiser' }] },
  { n: 8, q: "You have just made a trip. What is still to set up?", from: [{ id: 'today-setup-list--organiser' }] },
  { n: 9, q: "Has anything changed since you last looked?", from: [{ id: 'today-new-since-one--participant' }] },
  { n: 10, q: "You are Priya. Why is the amount you pay Olivia not the amount you owe her for the chalet?", from: [{ id: 'settle-why-open--participant' }] },
  { n: 11, q: "You are Olivia and have asked to remind Priya. Who sends the message, and how?", from: [{ id: 'settle-remind-sheet--organiser' }] },
  { n: 12, q: "Are the balances on this finished trip locked, and since when?", from: [{ id: 'today-frozen-since--participant' }] },
  { n: 13, q: "You are Priya and have sent £150.00. How do you stand now?", from: [{ id: 'hard-too-much-money-priya--participant' }] },
  { n: 14, q: "You are Priya. Your £30.00 is written down twice. How much do you owe?", from: [{ id: 'hard-look-alike-money-priya--participant' }] },
  { n: 15, q: "You are about to freeze. What are the two choices, and who pays what with the one chosen?", from: [{ id: 'freeze-step-both-choices--organiser' }] },
  { n: 16, q: "You type a door code weeks before the trip. When will people see it, and is it emailed?", from: [{ id: 'codes-add-before-the-trip--organiser' }] },
  { n: 17, q: "You are about to post a note with a door code in it. Who can read it, and where should the code go?", from: [{ id: 'note-with-a-code--organiser' }] },
  { n: 18, q: "What is Elif missing, and how do you put it right?", from: [{ id: 'people-give-a-place--organiser' }] },
  { n: 19, q: "Will your message to the group be shown on the invitation?", from: [{ id: 'invitation-tick-off--organiser' }] },
  { n: 20, q: "You are Priya and cannot see how to pay Olivia. Whom do you ask?", from: [{ id: 'payment-details-hidden-member--participant' }] },
  { n: 21, q: "You are Priya. Olivia sent you £40 by mistake. How much do you owe now?", from: [{ id: 'hard-reverse-money-priya--participant' }] },
  { n: 22, q: "You are Tom, not sure yet. Can you see the door code?", from: [{ id: 'stand-not-sure--diego' }] },
  { n: 23, q: "You are Olivia. Why does Priya get no emails?", from: [{ id: 'emails-skipped-reasons--organiser' }] },
  { n: 24, q: "You have no signal. What happens to the expense you typed?", from: [{ id: 'form-no-signal-foreign--participant' }] },
  { n: 25, q: "You are Priya. How much do you owe Olivia, and why is it more than £100?", from: [{ id: 'hard-reverse-money-priya--participant' }] },
  { n: 26, q: "You never got the £40. What do you tap, and what do you owe then?", from: [{ id: 'hard-reverse-money-priya--participant' }, { id: 'hard-reverse-settle-up-priya--participant' }] },
  { n: 27, q: "You are Olivia. Has Priya's money arrived? What do you wait for?", from: [{ id: 'hard-reverse-money-olivia--organiser' }] },
  { n: 28, q: "You are Olivia. Should you send Priya £50 now?", from: [{ id: 'hard-too-much-settle-up-olivia--organiser' }] },
  { n: 29, q: "You are Priya. Do you have to do anything?", from: [{ id: 'hard-too-much-settle-up-priya--participant' }] },
  { n: 30, q: "You are Olivia. You got £30 once. What do you tap?", from: [{ id: 'hard-look-alike-money-olivia--organiser' }, { id: 'hard-look-alike-settle-up-olivia--organiser' }] },
  { n: 31, q: "Add the rows of \"How this adds up\" aloud. Do you get the last line?", from: [{ id: 'money-sum-participant--participant' }] },
  { n: 32, q: "The same: add the rows aloud. Do you get the last line?", from: [{ id: 'money-sum-organiser--organiser' }] },
  { n: 33, q: "In the list person by person, why is this amount different from the one in Settle up?", from: [{ id: 'money-person-ledger-waiting--organiser' }] },
  { n: 34, q: "What is the money under \"Not settled on other trips\", and do you have to pay it here?", from: [{ id: 'settle-other-trips--organiser' }] },
  { n: 35, q: "You are the organiser. What happens if you tap \"Freeze balances\"? Can you undo it?", from: [{ id: 'freeze-section--organiser' }, { id: 'freeze-step-both-choices--organiser' }] },
  { n: 36, q: "Who pays for the items nobody has picked (¥4,200) if nobody does anything?", from: [{ id: 'money-read-itemised--participant' }, { id: 'settle-other-trips--organiser' }] },
  { n: 37, q: "You are in London. By when must you answer, on your own clock?", from: [{ id: 'stand-offer-live--tom' }] },
  { n: 38, q: "When is the trip?", from: [{ id: 'undecided-plan--participant' }] },
  { n: 39, q: "Would the button work? What happens when you tap it?", from: [{ id: 'money-add-expense-empty-form--organiser' }, { id: 'form-tapped-incomplete--organiser' }] },
  { n: 40, q: "With no signal: which buttons work? How can you tell?", from: [{ id: 'record-payment-no-signal--participant' }, { id: 'record-payment-no-signal--participant', scheme: 'dark' }] },
]
