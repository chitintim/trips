/**
 * The screens and states that have to be looked at, as data: who sees it, at which address, with what data, and the words that must be readable
 * before the picture is taken. How to get there is in states.ts; screens 1 to 147 are in screens.ts and keep their numbers. New numbers are given
 * in the order of this list, from 148: add at the end, never in the middle.
 *
 * `source` is the list that asked: "120 P4" is that package's list in the first wave's integration report, "124 W2" one of the second wave's.
 */
import type { Viewer } from './screens'

export interface Wanted {
  /** `<screen>-<state>`, the file's name after its number. */
  id: string
  viewer: Viewer
  url: string
  /** What the data has been made to be, in words. */
  data: string
  words: ReadonlyArray<string | RegExp>
  absent?: ReadonlyArray<string | RegExp>
  source: string
  db?: 'during'
  now?: string
  busy?: boolean
  desktop?: boolean
  /** The data gives Japow another number of places than 8, so the sweep's count of places does not apply. */
  otherPlaces?: boolean
  shows?: ReadonlyArray<string | RegExp>
  sameAs?: readonly number[]
  keepScroll?: boolean
  viewport?: { width: number; height: number }
  textSize?: number
  zone?: string
  /** Why no picture can be taken. Such an entry is reported, never dropped. */
  impossible?: string
}

/** Screens 1 to 147 as they were: all of them must still be captured. (37, 38 and 100 to 102 were never used.) */
export const EARLIER: readonly number[] = Array.from({ length: 147 }, (_, i) => i + 1).filter((n) => ![7, 8, 9, 37, 38, 100, 101, 102].includes(n))

/** Words a list asked for that one of the earlier screens already shows: they are asserted there. */
export const COVERED: Readonly<Record<number, { words: ReadonlyArray<string | RegExp>; absent?: ReadonlyArray<string | RegExp>; source: string }>> = {
  2: { words: ['Create your account'], absent: ['set up your account just now'], source: '120 P2' },
  64: { words: ["I've paid this", 'You can pay now.'], source: '120 P5' },
  65: { words: ['Who did you pay?', 'How was it paid?'], source: '120 P5' },
  66: { words: ['¥42,600 at 0.0052 = £221.52', 'Share £28.60'], source: '120 P5' },
  87: { words: ['Admin', 'Sign out'], source: '120 integration' },
  117: { words: ['Emails and reminders'], source: '120 P11' },
  122: { words: ['Paid by'], absent: ['Save changes'], source: '120 P4' },
  134: { words: ['The receipt was read as'], source: '120 P6' },
  138: { words: ['Someone else changed this expense'], source: '120 P6' },
  139: { words: ['Which amount did you mean?'], source: '120 P6' },
}

const J = '/00000000-0000-4000-8000-000000000100'
const DOLOMITES = '/00000000-0000-4000-8000-000000000102'
const SAIL = '/00000000-0000-4000-8000-000000000101'

type Extra = Partial<Omit<Wanted, 'id' | 'viewer' | 'url' | 'words' | 'data' | 'source'>>
const w = (id: string, viewer: Viewer, url: string, data: string, words: Wanted['words'], source: string, extra: Extra = {}): Wanted => ({ id, viewer, url, data, words, source, ...extra })
const during: Extra = { db: 'during' }

export const WANTED: Wanted[] = [
  // ------------------------------------------------------------- integration additions, wave 1
  w('today-plan-the-next-one', 'organiser', DOLOMITES, 'the finished trip, its organiser', ['Plan the next one'], '120 integration, P10'),
  w('today-add-expense-no-signal', 'participant', J, 'under way, signal lost on Today', ['Write it down now. Add it to the trip when you have signal.', 'Add expense'], '120 integration', during),
  w('profile-emails-from-link', 'participant', '/?profile=emails', 'the link in an email', ['Emails and reminders'], '120 integration, P2'),
  w('organise-emails-group-message', 'organiser', `${J}?tab=console`, 'a group message among what was sent', ['Message from an organiser'], '120 integration, 124 W5'),
  w('today-activity-put-down-as-going', 'participant', J, 'an organiser wrote a reply for somebody', ['put Nora down as going'], '120 integration'),
  w('people-invite-message', 'organiser', `${J}/people`, 'the invite sheet before a link is made', ["say if they're coming"], '120 integration'),
  // ------------------------------------------------------------- P1: no signal
  w('offline-saved-trip', 'participant', J, 'opened once, then no signal', ['No signal. This is your saved copy from 09:12.'], '120 P1', { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
  w('offline-saved-plan', 'participant', `${J}/plan`, 'opened once, then no signal', ['No signal. This is your saved copy from 09:12.'], '120 P1', { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
  w('offline-saved-money', 'participant', `${J}/money`, 'opened once, then no signal', ['No signal. This is your saved copy from 09:12.', 'You owe'], '120 P1', { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
  w('offline-saved-another-day', 'participant', J, 'opened the day before, then no signal', ['No signal. This is your saved copy from Mon 25 Jan, 09:12.'], '120 P1', { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
  w('offline-saved-your-trips', 'participant', '/', 'opened once, then no signal', ['No signal. This is your saved copy from 09:12.', 'Your trips'], '120 P1', { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
  w('offline-server-unreachable', 'participant', J, 'the phone says online, the server cannot be reached', ['Getting the latest. This is your copy from 09:12.'], '120 P1', { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
  w('offline-page-already-open', 'participant', J, 'signal lost under an open page', ['No signal. What you see may be out of date.'], '120 P1', during),
  w('offline-trip-not-saved', 'participant', DOLOMITES, 'a trip never opened on this phone', ["This trip isn't saved on this phone.", 'It loads by itself when your phone has signal.', 'Your trips'], '120 P1'),
  w('sign-in-signed-out-offline', 'participant', J, 'signed out with no signal', ["You're signed out on this phone."], '120 P1'),
  w('sign-in-ended', 'participant', J, 'the sign-in can no longer be renewed, on an open page', ['Your sign-in has ended.'], '120 P1'),
  w('loading-before-the-code', 'participant', J, 'the page before its code has run', [], '120 P1', { busy: true }),
  // ------------------------------------------------------------- P2: Your trips, admin, getting in
  w('dashboard-admin-amber', 'organiser', '/', 'the site admin, something needs a look', ['Your trips', 'Admin'], '120 P2', { desktop: true }),
  w('dashboard-admin-green-no-trips', 'organiser', '/', 'the site admin with no trips, all healthy', ['No trips yet', 'Admin'], '120 P2'),
  w('dashboard-things-waiting', 'participant', '/', 'a card with five kinds of thing waiting', ['A place is offered to you', 'and 3 more'], '120 P2'),
  w('dashboard-dates-not-decided', 'participant', '/', 'a trip whose dates are not decided', ['Dates not decided yet'], '120 P2'),
  w('dashboard-kept-expense', 'participant', '/', 'one expense kept on this phone', ['1 expense on this phone, not added yet'], '120 P2'),
  w('admin-users-header', 'organiser', '/admin?tab=users', 'the console', ['Your trips', 'Admin', 'Sign out'], '120 P2', { desktop: true }),
  w('join-places-reply-by-message', 'anonymous', '/join/LINKCODE1', 'two places left, a reply date and a message of over 500 characters', ['2 places left', 'Reply by', 'From Olivia', 'People on this trip can see your name, picture and email address.', '…'], '120 P2, 124 W4'),
  w('join-full', 'anonymous', '/join/LINKCODE1', 'a full trip', ['The trip is full. If you join, you can go on the waitlist.'], '120 P2'),
  w('join-what-it-means', 'anonymous', '/join/LINKCODE1', 'the invitation, addresses seen by people on the trip', ["Joining doesn't say you're coming. You answer that next.", "It's free, and it opens in your browser.", 'People on this trip can see your name, picture and email address.'], '120 P2, 124 integration'),
  w('sign-up-code-ok', 'anonymous', '/signup?code=LINKCODE1', 'a good code, More choices closed', ['More choices'], '120 P2'),
  w('sign-up-more-choices', 'anonymous', '/signup?code=LINKCODE1', 'a good code, More choices open', ['More choices', 'Password'], '120 P2'),
  w('sign-up-code-expired', 'anonymous', '/signup?code=ABCD1234', 'an expired code', ['This invitation has expired.'], '120 P2'),
  w('sign-up-code-sent', 'anonymous', '/signup?code=LINKCODE1', 'after "Send my code"', ['Sent to priya@example.test.', 'Wrong address?'], '120 P2'),
  w('sign-in-to-see-the-trip', 'anonymous', J, 'a trip link while signed out', ['Sign in to see the trip'], '120 P2'),
  w('sign-in-expired-link', 'anonymous', '/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', 'a dead email link', ['That link has expired. Ask for a new code below.'], '120 P2'),
  w('reset-password-expired', 'anonymous', '/reset-password#error=access_denied&error_code=otp_expired&error_description=x', 'a dead reset link', ['This link has expired', 'Request a new one.'], '120 P2'),
  // ------------------------------------------------------------- P3: the shell and search
  w('plan-200-percent-text-320', 'organiser', `${J}/plan`, '320 wide, text twice the size', ['Japow 2027'], '120 P3'),
  w('today-150-percent-text-320', 'organiser', J, '320 wide, text one and a half times', ['Japow 2027'], '120 P3'),
  w('today-200-percent-text-320', 'organiser', J, '320 wide, text twice the size', ['Japow 2027'], '120 P3'),
  w('menu-organiser-groups', 'organiser', J, 'the menu: search, invite, calendar, profile, organising', ['Search this trip', 'Plan, bookings, expenses, people, notes', 'Invite someone', 'Replies and places', 'Delete trip'], '120 P3'),
  w('menu-archived', 'participant', J, 'an archived trip', ['Search this trip', 'Profile'], '120 P3', { absent: ['Invite someone'] }),
  w('today-desktop-sidebar', 'organiser', J, 'the sidebar on a desktop', [], '120 P3', { desktop: true }),
  w('search-opened-lately', 'organiser', J, 'search, after one result was opened', ['Opened lately'], '120 P3'),
  w('search-booking-reference', 'organiser', J, 'a booking with no plan item', ['ref-1003', 'REF-1003'], '120 P3'),
  w('search-forty-results', 'organiser', J, '40 expenses match', [/Show all 4\d/], '120 P3'),
  w('search-nothing', 'organiser', J, 'nothing matches', ['Nothing on this trip matches "xyz".'], '120 P3'),
  w('search-no-signal', 'organiser', J, 'results with no signal', ['dinner'], '120 P3'),
  w('add-sheet-no-signal', 'participant', J, 'under way, no signal', ['Write it down now. Add it to the trip when you have signal.', 'Needs signal'], '120 P3, 124 W6', during),
  w('skip-link-focused', 'organiser', `${J}/plan`, 'Tab once', ['Skip to the content'], '120 P3'),
  w('archive-money-owed', 'organiser', J, 'money still owed', ['Some money isn', 'pays'], '120 P3, 124 W1'),
  w('archive-somebody-else-did', 'organiser', J, 'another organiser archived while the sheet was open', ['Already archived', 'Somebody did it just before you'], '120 P3'),
  // ------------------------------------------------------------- P4: money, explained
  w('money-owed-sentence', 'organiser', `${J}/money`, 'Olivia is owed, a payment waits', ["You're owed £5,769.79", 'Not confirmed yet'], '120 P4, 124 W1'),
  w('money-owing-sentence', 'participant', `${J}/money`, 'Priya owes', ['You owe £1,205.45'], '120 P4'),
  w('money-sum-organiser', 'organiser', `${J}/money`, 'How this adds up, for the person owed', ['The biggest parts', 'By category and day'], '120 P4'),
  w('money-sum-participant', 'participant', `${J}/money`, 'How this adds up, for the person who owes', ['To settle up', 'You pay'], '120 P4'),
  w('money-person-ledger-waiting', 'organiser', `${J}/money`, 'Jun has sent a payment that waits', ['Jun Tanaka', 'not confirmed yet'], '120 P4, 124 W1'),
  w('money-read-plain', 'participant', `${J}/money`, 'an expense to read', ['Goggles bulk order', 'Your part', '£23.63', 'Something wrong?'], '120 P4'),
  w('money-read-foreign', 'organiser', `${J}/money`, 'a yen expense with its receipt', ['Ramen crawl booking fee', '¥8,800', '£45.76'], '120 P4'),
  w('money-read-itemised', 'participant', `${J}/money?expense=00000000-0000-4000-8000-000000000401`, 'an itemised receipt', ['Who had what'], '120 P4'),
  w('money-read-deleted', 'participant', `${J}/money?expense=00000000-0000-4000-8000-000000000999`, 'a link to an expense that is gone', ["That expense isn't there any more."], '120 P4'),
  w('money-something-wrong', 'participant', `${J}/money`, 'the message to send about an expense', ['Message', 'Copy message'], '120 P4'),
  w('money-search-no-match', 'participant', `${J}/money`, 'a search that finds nothing', ['No expense matches that.'], '120 P4'),
  w('money-carried-over', 'participant', `${J}/money`, 'money carried over from the Dolomites', [/Dolomites 2026|Carried over/], '120 P4'),
  // ------------------------------------------------------------- P5: settling up
  w('settle-why-this-person', 'participant', `${J}/money`, 'fewest payments sends the lot to one person', [/fewer payments|Payments are combined/, "What you'd pay person by person"], '120 P5'),
  w('settle-why-open', 'participant', `${J}/money`, 'the same, opened', ["What you'd pay person by person", '1 other payment'], '120 P5'),
  w('settle-did-you-pay', 'participant', `${J}/money`, 'after "I\'ve paid this"', ['Did you pay', 'Change the details'], '120 P5'),
  w('settle-amount-changed', 'participant', `${J}/money`, 'an expense arrived after the amount was copied', ['The amount has changed to', 'since.'], '120 P5'),
  w('settle-payer-no-signal', 'participant', `${J}/money`, 'the person who owes, with no signal', ['Needs signal'], '120 P5, 124 W2', { absent: [] }),
  w('record-payment-no-signal', 'participant', `${J}/money`, 'the record form, signal lost', ['Needs signal', 'Record a payment'], '124 W2'),
  w('did-you-pay-no-signal', 'participant', `${J}/money`, '"Did you pay?", signal lost', ['Did you pay', 'Needs signal'], '124 W2'),
  w('settle-payer-frozen', 'participant', `${J}/money`, 'balances frozen', ['Nobody can add or change an expense'], '120 P5'),
  w('settle-remind-sheet', 'organiser', `${J}/money`, 'the message asking to be paid', ['Remind', 'could you send me'], '120 P5'),
  w('settle-who-pays-whom', 'organiser', `${J}/money`, 'the list to send round', ['Japow 2027, who pays whom'], '120 P5'),
  w('settle-ask-them', 'participant', `${J}/money`, 'a member asks for the balances to be frozen', ['could you tap Freeze balances'], '120 P5'),
  w('settle-finished-organiser', 'organiser', `${J}/money`, 'the trip is over and not square, organiser', ['Everybody picks what they had', 'Freeze balances'], '120 P5', { now: '2027-02-03T09:30:00.000Z' }),
  w('settle-finished-member', 'participant', `${J}/money`, 'the trip is over and not square, member', ['Everybody picks what they had'], '120 P5', { now: '2027-02-03T09:30:00.000Z' }),
  w('record-payment-other-currency', 'participant', `${J}/money`, 'paid in yen', ['I paid ¥', 'in cash'], '120 P5'),
  w('settle-payment-rows', 'marcus', `${J}/money`, 'one payment waiting, one received', ['Not confirmed yet', 'Received'], '120 P5'),
  w('settle-other-trips', 'organiser', `${J}/money`, 'money still owed on an old trip', ['from other trips', 'Add to this trip'], '120 P5'),
  w('confirm-payment-not-received', 'anonymous', '/confirm-payment#t=design-token-payment&a=yes', 'the link in the email', ["No, I haven't received it"], '120 P5'),
  w('settle-freeze-before-unfreezing', 'organiser', `${DOLOMITES}/money?tab=settle-up`, 'a frozen trip, organiser', ['If you unfreeze'], '120 P5'),
  // ------------------------------------------------------------- P6: the form
  w('form-last-currency', 'organiser', `${J}/money`, 'the last expense added here was in yen', ['¥', 'GBP'], '120 P6'),
  w('form-split-somebody-not-sure', 'organiser', `${J}/money`, 'one person not sure', ['Everyone going', 'Clear', 'Not going, or not sure yet'], '120 P6, 124 W6'),
  w('form-split-shares', 'organiser', `${J}/money`, 'split by shares', ['½', 'Paying for a guest as well? Give yourself 2 shares.'], '120 P6'),
  w('form-same-as-last-time', 'organiser', `${J}/money`, 'the last expense was split among two', ['Split it like last time'], '120 P6'),
  w('form-same-as-last-time-eight', 'organiser', `${J}/money`, 'the last expense was split among seven', ['Split it like last time', 'and '], '124 W6'),
  w('form-leave-them-out', 'organiser', `${J}/money`, 'somebody arrives after today', ['Were they part of it?'], '120 P6', during),
  w('form-no-signal-foreign', 'participant', `${J}/money`, 'a yen amount with no signal', ['Keep on this phone', 'Needs signal'], '120 P6, 124 W6', during),
  w('form-no-answer', 'organiser', `${J}/money`, 'the save gets no answer', ["We couldn't tell if that saved. Keep it on this phone? It won't be added twice.", 'Try again'], '120 P6'),
  w('form-already-added', 'organiser', `${J}/money`, 'the answer was lost and the amount changed', ['This was already added as', 'Change it'], '120 P6'),
  w('today-two-kept', 'participant', J, 'two expenses kept on this phone', ['2 expenses on this phone, not added yet'], '120 P6', during),
  w('money-one-kept', 'participant', `${J}/money`, 'one expense kept on this phone', ['1 expense on this phone, not added yet'], '120 P6, P7'),
  w('money-kept-list', 'participant', `${J}/money`, 'two kept, listed', ['Ramen', 'Taxi', 'Remove'], '120 P6'),
  w('today-kept-before-trip', 'participant', J, 'kept before the trip starts', ['not added yet'], '124 W3'),
  w('form-money-back', 'organiser', `${J}/money`, 'some money came back', ['How much came back?', '− £10.00 ='], '120 P6'),
  w('form-negative-amount', 'organiser', `${J}/money`, 'an amount below nothing', ['For money back, open the expense'], '120 P6'),
  w('form-both-changed-split', 'organiser', `${J}/money`, 'two people changed the split', ['Keep my form as it is'], '120 P6'),
  w('form-both-changed-photo', 'organiser', `${J}/money`, 'two people changed the photo', ['Use their photo', 'Use my photo'], '120 P6'),
  w('form-itemised-no-signal', 'organiser', `${J}/money`, 'itemising with no signal', ['Needs signal'], '120 P6'),
  w('form-receipt-row-no-signal', 'participant', `${J}/money`, 'the form opened with no signal', ['Scan or attach a receipt', 'Needs signal'], '124 W6', during),
  w('form-photo-then-no-signal', 'participant', `${J}/money`, 'a photo picked, then no signal', ['No signal'], '124 W6', during),
  w('form-photo-buttons-no-signal', 'participant', `${J}/money`, 'signal lost on the photo buttons', ['Needs signal. What you typed is kept.'], '124 W6', during),
  w('form-upload-signal-lost', 'participant', `${J}/money`, 'signal lost while the photo goes up', ["Scanning needs a connection. Type the items in now"], '124 W6', during),
  w('form-read-signal-lost', 'participant', `${J}/money`, 'signal lost while the receipt is read', ["Your photo is kept. Type the items in now"], '124 W6', during),
  w('form-still-loading', 'participant', `${J}/money`, 'the form has not arrived yet', ['Add expense'], '124 W6', { db: 'during', busy: true }),
  w('form-would-not-load', 'participant', `${J}/money`, 'the form will not load', ["Couldn't open the form. Try again."], '124 W6', during),
  // ------------------------------------------------------------- P7: where you stand
  w('stand-offer-live', 'tom', J, 'a place held for Tom', ["There's a place for you until", 'Take the place', 'No thanks'], '120 P7', { otherPlaces: true }),
  w('stand-offer-ended', 'tom', J, 'the offer ran out', ['on the waitlist'], '120 P7', { now: '2027-01-12T09:30:00.000Z' }),
  w('stand-waitlist', 'hannah', J, 'second on the waitlist', ["You're 2nd on the waitlist", 'If you get a place'], '120 P7'),
  w('stand-not-sure', 'diego', J, 'not sure yet', ["You're not sure yet", 'If you decide to come'], '120 P7'),
  w('stand-just-said-yes', 'diego', `${J}?open=rsvp`, 'room for one more, after "I\'m in"', ["You're in. Next: add when you arrive."], '120 P7', { otherPlaces: true }),
  w('stand-going-on-the-trip', 'participant', J, 'under way', ["You're going", 'You owe £1,205.45 to Olivia'], '120 P7, 124 W3', during),
  w('stand-nothing-to-do', 'participant', J, 'nothing left to do, travel added', ['Nothing needs you right now.'], '120 P7'),
  w('stand-dates-not-decided', 'participant', J, 'the dates are being asked', ['Dates not decided', '2 options'], '120 P7'),
  w('stand-you-said-dates-work', 'newcomer', J, 'the dates are decided, Nora had said yes to them', ['You said', 'works for you.'], '120 P7', { otherPlaces: true }),
  w('stand-payment-to-confirm', 'organiser', J, 'Jun says they paid', ["Did Jun's £150.00 arrive?"], '120 P7'),
  w('note-composer-keep-at-top', 'organiser', J, 'a new note', ['Keep at the top'], '120 P7'),
  w('note-posted-tell-the-group', 'organiser', J, 'after posting', ['Note posted', 'Tell the group'], '120 P7'),
  w('note-tell-the-group-sheet', 'organiser', J, 'the message for the group', ['Tell the group', 'Message'], '120 P7'),
  w('todos-if-you-get-a-place', 'hannah', `${J}?open=todos-all`, 'waitlisted, every to-do', ['If you get a place'], '120 P7'),
  w('stand-finished-reminders-on', 'participant', DOLOMITES, 'finished, reminders on', ["We'll email you if that changes."], '120 P7'),
  w('stand-finished-reminders-off', 'participant', DOLOMITES, 'finished, reminders off', ['Nothing here needs you any more.'], '120 P7', { absent: ["We'll email you if that changes."] }),
  // ------------------------------------------------------------- P8: on the trip
  w('essentials-twelve-bookings', 'organiser', J, 'under way, twelve more bookings', ['All bookings (', 'Villa Shirakaba'], '120 P8, 124 integration', during),
  w('essentials-stay-no-address', 'participant', J, 'the stay has no address', ['Villa Shirakaba'], '120 P8', during),
  w('essentials-nothing', 'participant', J, 'no stay and no bookings', ['Day 2 of 8'], '120 P8', { db: 'during', absent: ['Show this at the door'], keepScroll: true, shows: ['Add expense'] }),
  w('essentials-show-at-the-door', 'participant', J, 'the big view of the stay', ['Show this at the door', 'Echoland', 'REF-1001'], '120 P8', during),
  w('essentials-bookings-and-references', 'participant', J, 'every booking', ['Bookings and references', 'REF-1001'], '120 P8', during),
  w('plan-days-references', 'participant', `${J}/plan`, 'under way, references on their days', ['REF-1003', 'REF-1001'], '120 P8', during),
  w('plan-item-address-organiser', 'organiser', `${J}/plan?open=item:00000000-0000-4000-8000-000000000805`, 'the stay on the plan, organiser', ['Echoland', 'Copy', 'Show at the door', 'Share'], '120 P8', during),
  w('plan-item-address-member', 'participant', `${J}/plan?open=item:00000000-0000-4000-8000-000000000805`, 'the stay on the plan, member', ['Echoland', 'Show at the door', 'Share'], '120 P8', during),
  w('plan-item-no-place', 'organiser', `${J}/plan?open=item:00000000-0000-4000-8000-000000000808`, 'an item with no place', ['Add a place'], '120 P8', during),
  w('share-day', 'organiser', `${J}/plan`, 'one day to send on', ['Message', 'First lifts at Happo-one'], '120 P8', during),
  w('share-whole-plan', 'organiser', `${J}/plan`, 'the whole plan to send on', ['Message', 'Welcome dinner'], '120 P8', during),
  w('share-item', 'organiser', `${J}/plan?open=item:00000000-0000-4000-8000-000000000805`, 'one item to send on', ['Message', 'Villa Shirakaba'], '120 P8', { db: 'during', absent: ['REF-1001'] }),
  w('plan-saved-tell-the-group', 'organiser', `${J}/plan?open=item:00000000-0000-4000-8000-000000000806`, 'an event moved', ['Saved', 'Tell the group'], '120 P8', during),
  w('plan-tell-the-group-sheet', 'organiser', `${J}/plan?open=item:00000000-0000-4000-8000-000000000806`, 'the message about the move', ['Tell the group', 'Message'], '120 P8', during),
  w('plan-editor-changed-meanwhile', 'organiser', `${J}/plan?open=item:00000000-0000-4000-8000-000000000806`, 'somebody else changed the event', ['Someone else'], '120 P8', during),
  w('essentials-codes', 'participant', J, 'codes and numbers, ten of them', ['Codes and numbers (10)'], '120 P8', during),
  w('essentials-add-code', 'organiser', J, 'the form for a code', ['Add a code or number', 'Label', 'Code or number'], '120 P8', during),
  w('today-now-next-note', 'participant', J, 'under way, seen from London', ['Tokyo time'], '120 P8', during),
  // ------------------------------------------------------------- P9: replies and people
  w('people-offer-sheet', 'tom', `${J}/people`, 'a place held for Tom', ["There's a place for you", 'Say by', "You'll leave the waitlist."], '120 P9', { otherPlaces: true }),
  w('people-offer-terms', 'tom', `${J}/people`, 'taking the place', ["I'm in", 'Take the place'], '120 P9', { absent: [/Reply by/] , otherPlaces: true }),
  w('people-reply-first-step', 'newcomer', `/00000000-0000-4000-8000-000000000106?open=rsvp`, 'not replied, a limit and a date', ["You can still reply after that, but we can't hold a place for you."], '120 P9, 124 W3'),
  w('people-reply-im-in-terms', 'newcomer', `/00000000-0000-4000-8000-000000000106?open=rsvp`, 'something is booked already', ["I'm in"], '120 P9'),
  w('people-reply-not-sure', 'newcomer', `/00000000-0000-4000-8000-000000000106?open=rsvp`, 'not sure, waiting on a date and somebody', ['Everyone on the trip can see this.', 'A date', 'Someone else'], '120 P9'),
  w('people-youre-going', 'participant', `${J}/people`, 'going, with bookings paid for', ['Booked for you so far', 'At the moment you owe'], '120 P9'),
  w('people-cancel-my-place', 'participant', `${J}/people`, 'dropping out', ['Cancel my place', 'At the moment you owe'], '120 P9'),
  w('people-reminded', 'organiser', `${J}/people`, 'somebody reminded three days ago', ['reminded 3 days ago'], '120 P9', { now: '2027-01-09T09:30:00.000Z' }),
  w('people-sheet-organiser', 'organiser', `${J}/people`, 'a person, seen by the organiser', ['Alexander', 'Send a reminder', 'Remove from trip'], '120 P9, 124 W1'),
  w('people-sheet-member', 'participant', `${J}/people`, 'a person, seen by a member', ['Alexander'], '120 P9', { absent: ['Remove from trip', 'Send a reminder'] }),
  w('people-reply-for-somebody', 'organiser', `${J}/people`, 'writing down a reply', ["They'll see that you put this in"], '120 P9'),
  w('people-arrivals', 'organiser', `${J}/people`, 'who arrives and leaves when', ['Arrivals and departures', 'No travel added yet'], '120 P9'),
  w('people-arrivals-share', 'organiser', `${J}/people`, 'the same, to send', ['Message', 'who arrives and leaves when'], '120 P9'),
  w('travel-same-day', 'participant', `${J}/people`, 'somebody else arrives the same day', ['the same day, also at NRT'], '120 P9'),
  w('people-replies-and-places-below', 'organiser', `${J}/people`, 'fewer places than people going', ['already going'], '120 P9', { otherPlaces: true }),
  w('people-replies-and-places-more', 'organiser', `${J}/people`, 'More open', ['Reset replies'], '120 P9'),
  w('people-add-replies-off', 'organiser', `${J}/people`, 'the invite sheet with replies off', ["You aren't asking if people are coming.", "Ask if they're coming"], '120 P9'),
  // ------------------------------------------------------------- P10: organising
  w('new-trip-people-step', 'organiser', '/', 'a trip more than six weeks off', ["Ask people if they're coming", 'Places', 'Reply by', 'in two weeks'], '120 P10'),
  w('today-setup-list', 'organiser', SAIL, 'a new trip', ['Invite', 'Hide this'], '120 P10, 124 W3'),
  w('edit-move-the-trip', 'organiser', J, 'new dates for a trip people said yes to', ['Move the trip?', 'Keep the old dates'], '120 P10'),
  w('edit-dates-changed-meanwhile', 'organiser', J, 'the dates were changed elsewhere', ['changed'], '120 P10'),
  w('edit-tell-the-group', 'organiser', J, 'after moving', ['Tell the group', 'instead of'], '120 P10'),
  w('remind-several', 'organiser', `${J}?tab=console`, 'one reminder for several things', ['Remind', 'Share'], '120 P10'),
  w('remind-one', 'organiser', `${J}?tab=console`, 'one reminder for one thing', ['Remind', 'Share'], '120 P10'),
  w('remind-again-today', 'organiser', `${J}?tab=console`, 'already reminded today', ['Not now'], '120 P10'),
  w('message-everybody', 'organiser', `${J}?tab=console`, 'one message to everybody who owes a thing', ['Message', 'Priya'], '120 P10'),
  w('waiting-on-replies-off', 'organiser', `${J}?tab=console`, 'reminders off', ['Reminders are off'], '120 P10'),
  w('organise-plan-the-next', 'organiser', `${DOLOMITES}?tab=console`, 'a finished trip', ['Plan the next one'], '120 P10, 124 W5'),
  w('new-trip-next-people', 'organiser', `${DOLOMITES}?tab=console`, 'the next trip, nobody ticked', ['Marcus', 'Priya'], '120 P10'),
  w('booking-add-amount', 'organiser', `${J}?tab=console`, 'a new booking', ['Add a booking', 'Amount', 'Paid by'], '120 P10'),
  // ------------------------------------------------------------- P11: receipts and the account
  w('claim-nothing-tapped', 'participant', '/claim/JAPOWDINE', 'sent to the table', ["That's everything"], '120 P11'),
  w('claim-how-sharing-works', 'participant', '/claim/JAPOWDINE', 'a trip in Japan, seen from London', ['How sharing works', 'Tokyo'], '120 P11'),
  w('claim-kept-picks', 'participant', '/claim/JAPOWDINE', 'picks kept after a reload', ['Your picks were kept', 'Save my items'], '120 P11'),
  w('claim-not-saved', 'participant', '/claim/JAPOWDINE', 'the receipt closed while a pick waited', ['Not saved'], '120 P11'),
  w('claim-claimed-by-others', 'participant', '/claim/JAPOWDINE', 'a line already claimed', ['can change it.'], '120 P11'),
  w('claim-original-shown', 'participant', '/claim/JAPOWDINE', 'the receipt as printed', ['カツカレー'], '120 P11'),
  w('receipt-link-no-signal', 'anonymous', '/receipt#t=design-token-receipt', 'the emailed link, signal lost', ['No signal'], '120 P11'),
  w('answer-flow-finished', 'participant', `${J}?open=answer-all`, 'after the last question, every one skipped', ['Your answers', /Answer (it|them) now/], '120 P11'),
  w('question-who-chose', 'organiser', `${J}/plan`, 'who chose an option', ['Marcus Oyelaran'], '120 P11'),
  w('profile-emails-two-money-off', 'participant', '/?profile=emails', 'two switches, money emails off', ['Messages from organisers come in it.'], '120 P11, 124 W4'),
  w('profile-emails-not-available', 'participant', '/?profile=emails', 'the settings cannot be read', ["We can't show the main email switches just now. The ones for each trip below still work."], '124 W4'),
  w('profile-what-others-see', 'participant', J, 'addresses seen by people on the trip', ['What others can see', 'email address'], '120 P11, 124 W4'),
  w('profile-what-others-see-locked', 'participant', J, 'after the column lockdown: organisers only', [], '124 W4', { impossible: 'CONTACTS_LOCKED in src/lib/contactsLocked.ts is a build constant, false until the lockdown migration is live; both texts are unit-tested (contactWords.test)' }),
  w('unsubscribe-everything', 'anonymous', '/unsubscribe#t=design-token-unsubscribe', 'an old link that stops everything', ['Stop'], '120 P11, 124 W4'),
  w('sign-out-with-kept', 'participant', `${J}/money`, 'signing out with an expense kept', ['Sign out anyway'], '120 P11'),
  w('admin-not-available', 'organiser', '/admin', 'the database without the new functions', ["The admin pages aren't available just now."], '124 W4'),
  w('admin-users-not-available', 'organiser', '/admin?tab=users', 'the list of users cannot be read', ["The list of users isn't available just now."], '124 W4'),
  w('sign-in-just-signed-out', 'participant', J, 'just signed out', ['Sign in'], '124 W4', { absent: ['Welcome back'] }),
  w('sign-up-welcome-unnamed', 'anonymous', '/join/LINKCODE1', 'the welcome after joining, a companion with no name', ['Someone'], '124 W4'),
  w('money-payer-left', 'participant', `${J}/money`, 'the payer of the villa has left the trip', ['Olivia'], '124 W4', { absent: ['Former member'] }),
  // ------------------------------------------------------------- P18: since you looked, and the cost
  w('today-new-since-one', 'participant', J, 'an event moved since the last visit', ['New since', '(was', 'Got it'], '120 P18'),
  w('today-new-since-twelve', 'participant', J, 'twelve changes since the last visit', ['New since', 'Show 7 more'], '120 P18'),
  w('today-note-sheet', 'participant', J, 'a note opened from the changes', ['Bring cash'], '120 P18'),
  w('cost-planned-only', 'participant', J, 'nothing logged yet', ['for you', "From what’s planned so far.", 'Nothing to pay yet'], '120 P18'),
  w('cost-logged-and-planned', 'participant', J, 'logged and planned', ['so far', 'more is planned', 'You owe £'], '120 P18'),
  w('cost-unsure', 'participant', J, 'a loose stay expense', ['Some planned costs may already be in here.'], '120 P18'),
  w('cost-waitlist', 'hannah', J, 'waitlisted, no expenses of theirs', ['You’ll see your costs if you get a place.'], '120 P18'),
  w('cost-finished', 'participant', DOLOMITES, 'finished', ['Your share'], '120 P18'),
  w('cost-whats-in-it', 'participant', J, 'what the figure is made of', ['Already bought'], '120 P18'),
  w('today-recent-activity', 'participant', J, 'recent activity open', ['Recent activity', 'added'], '120 P18'),
  // ------------------------------------------------------------- wave 2: freezing
  w('freeze-step-both-choices', 'organiser', `${J}/money`, 'a chain, so the two lists differ', ['Freeze balances?', 'Fewest payments', 'Everyone pays back who paid for them', 'Freeze balances'], '124 W2'),
  w('freeze-step-list-changed', 'organiser', `${J}/money`, 'an expense arrived while the step was open', ['The payments changed while this was open. Check the new list, then freeze.'], '124 W2'),
  w('freeze-section', 'organiser', `${J}/money`, 'the freeze section', ['Freeze balances'], '124 W2'),
  w('freeze-leftovers', 'organiser', `${J}/money`, 'a receipt with items nobody claimed', ['Share it out, then freeze'], '124 W2'),
  w('freeze-somebody-just-after', 'organiser', `${J}/money`, 'another organiser froze a moment later', ['Marcus froze the balances just after you.'], '124 integration'),
  w('settle-without-this-payment', 'organiser', `${J}/money`, 'frozen "everyone pays back", a payment waits', [/part of it|more than needed|expecting|extra|left to come|pay back/], '124 integration'),
  w('money-without-this-payment', 'organiser', `${J}/money`, 'frozen "everyone pays back", a payment waits', [/extra|left to come|pay back/], '124 integration'),
  w('payment-details-hidden-member', 'participant', `${J}/money`, 'payment details this person may not see', ["Ask an organiser for Olivia's payment details."], '124 W2'),
  w('payment-details-hidden-record', 'participant', `${J}/money`, 'the same, on the record form', ['Record a payment'], '124 W2'),
  w('payment-details-hidden-organiser', 'marcus', `${J}/money`, 'the same, seen by another organiser', ['Ask Olivia how to pay.'], '124 W2'),
  w('leave-waiting-payment', 'participant', J, 'square but for a payment nobody has confirmed', [/hasn.t confirmed your £100\.00 payment yet/], '124 W1'),
  w('money-what-you-paid-net', 'participant', `${J}/money?tab=my-spending`, 'what you paid and owe, with the balance', ['What you paid and owe'], '124 W1'),
  // ------------------------------------------------------------- wave 2: the last week, codes and places
  w('good-to-have-day-8', 'participant', J, 'eight days before: not shown yet', ["You're going"], '124 W3', { now: '2027-01-16T09:30:00.000Z', absent: ['Good to have', '4471#'] }),
  w('good-to-have-day-7', 'participant', J, 'seven days before', ['Good to have', '4471#'], '124 W3', { now: '2027-01-17T09:30:00.000Z' }),
  w('good-to-have-day-1', 'participant', J, 'the day before', ['Good to have', '4471#'], '124 W3', { now: '2027-01-23T09:30:00.000Z' }),
  w('good-to-have-organising-row', 'organiser', J, 'before the last week: where codes are typed', ['Add door codes and Wi-Fi', 'from 17 Jan'], '124 W3'),
  w('codes-nothing-yet', 'organiser', J, 'the empty codes sheet', ['Nothing has been added yet.'], '124 W3'),
  w('codes-add-before-the-trip', 'organiser', J, 'a code typed weeks before', ['People who are going see this from 17 Jan'], '124 W3'),
  w('codes-add-replies-off', 'organiser', J, 'the same with replies off', ['17 Jan'], '124 W3', { otherPlaces: true }),
  w('good-to-have-no-place', 'participant', J, 'said yes after replies closed', ['Once they have, door codes, tickets and how to pay people show here.'], '124 W3', { now: '2027-01-17T09:30:00.000Z' }),
  w('note-with-a-code', 'organiser', J, 'a note with a door code in it', ['Codes are safer under Good to have.'], '124 W3'),
  w('tell-the-group-with-a-code', 'organiser', J, 'a message with a code in it', ['code'], '124 W3'),
  w('tell-the-group-refused', 'organiser', J, 'the server refuses a saved code', ['This has a door code or booking number in it'], '124 W3'),
  w('today-frozen-since', 'participant', DOLOMITES, 'finished, balances frozen', ['Balances are frozen'], '124 W3'),
  // ------------------------------------------------------------- wave 2: contacts, the fourth batch switched on
  w('people-not-joined', 'organiser', `${J}/people`, 'somebody has not joined', ["hasn't joined yet"], '124 W5'),
  w('people-not-joined-sheet', 'organiser', `${J}/people`, 'their sheet', ["hasn't joined yet. No emails go out to somebody who hasn't opened the trip link.", 'Send the trip link'], '124 W5'),
  w('people-send-link-message', 'organiser', `${J}/people`, 'a live link: the message', ['Message', '/join/LIVECODE'], '124 W5'),
  w('people-send-link-no-link', 'organiser', `${J}/people`, 'no live link: the invite panel', ['Make an invite link'], '124 W5'),
  w('people-same-name', 'organiser', `${J}/people`, 'two people share a name', ['marcus@example.test', 'jun@example.test'], '124 W5'),
  w('people-no-place', 'organiser', `${J}/people`, 'somebody said yes after replies closed', ['said yes after replies closed'], '124 W5'),
  w('people-give-a-place', 'organiser', `${J}/people`, 'their sheet', ['No door codes, tickets or payment details until you give them their place.', 'Give them a place'], '124 W5'),
  w('waiting-on-not-joined', 'organiser', `${J}?tab=console`, 'a to-do waits on somebody not joined', ["hasn't joined yet", 'Send the trip link'], '124 W5'),
  w('emails-skipped-reasons', 'organiser', `${J}?tab=console`, 'why emails did not go', ['They haven’t joined the trip yet', 'They turned these emails off', 'They have no email address', 'Message from an organiser'], '124 W5'),
  w('invitation-tick-off', 'organiser', `${J}/people`, 'the message is not on the invitation', ['Show this on the invitation too', 'Only people on the trip see it.'], '124 W5'),
  w('invitation-tick-with-code', 'organiser', `${J}/people`, 'ticked, a code and over 500 characters', ['The invitation shows the first 500 characters.', 'This looks like a code or a password.'], '124 W5'),
  w('invitation-tick-changed-meanwhile', 'organiser', `${J}/people`, 'another organiser changed the settings', ['Somebody else changed these settings'], '124 W5', { otherPlaces: true }),
  w('reply-for-they-said-no', 'organiser', `${J}/people`, 'they answered themselves meanwhile', ['answered "Not going", so only they can change it.'], '124 W5'),
  w('reply-for-not-joined', 'organiser', `${J}/people`, 'writing a reply for somebody not joined', ["This doesn't count as joining. Send them the trip link as well."], '124 W5'),
  w('add-a-person-done', 'organiser', `${J}/people`, 'after adding somebody', ['Send them the trip link: until they open it, they get no emails.'], '124 W5'),
  w('dashboard-answer-about-a-payment', 'participant', '/', 'a payment needs an answer', ['payments you sent'], '124 W5'),
  w('people-offer-and-withdraw', 'organiser', `${J}/people`, 'a place held on the waitlist', ['Withdraw offer'], '124 W5', { otherPlaces: true }),
  w('assistant-im-in-card', 'participant', J, 'the assistant proposes "I\'m in"', ["I'm in"], '124 W5', { otherPlaces: true }),
  w('booking-with-a-file', 'organiser', `${J}?tab=console`, 'a booking with a ticket kept', ['PDF attached'], '124 W5, W8 item 2'),
  // ------------------------------------------------------------- wave 2: the same screens with the fourth batch off
  w('off-people', 'organiser', `${J}/people`, 'the database without the fourth batch', ['Alexander'], 'W8 item 2', { absent: ["hasn't joined yet", 'said yes after replies closed', 'nora@example.test'] }),
  w('off-person-sheet', 'organiser', `${J}/people`, 'a person, batch off', ['Nora'], 'W8 item 2', { absent: ["hasn't joined yet", 'Give them a place', 'Write down their reply', 'Send the trip link'] }),
  w('off-today', 'participant', J, 'the last week, batch off', ["You're going"], 'W8 item 2', { now: '2027-01-17T09:30:00.000Z', absent: ['Codes and numbers', '4471#'] }),
  w('off-organising', 'organiser', J, 'the organiser before the trip, batch off', ['Organising'], 'W8 item 2', { absent: ['Add door codes and Wi-Fi'] }),
  w('off-booking', 'organiser', `${J}?tab=console`, 'a new booking, batch off', ['Add a booking'], 'W8 item 2', { absent: ['Add a file'] }),
  w('off-emails', 'participant', '/?profile=emails', 'one email switch', ['Emails and reminders'], 'W8 item 2, 120 P11', { absent: ['Messages from organisers come in it.'] }),
  w('off-replies-and-places', 'organiser', `${J}/people`, 'replies and places, batch off', ['Replies and places'], 'W8 item 2', { absent: ['Show this on the invitation too'] }),
  w('off-tell-the-group', 'organiser', J, 'the group message, batch off', ['Tell the group'], 'W8 item 2', { absent: ['daily email'] }),
  // ------------------------------------------------------------- wave 2: one position, three hard states, both people, five places
  ...hardStates(),
  // Added at the end: a number, once given, stays.
  ...fixRoundTwo(),
  ...repairs(),
]

/** The repairs after the final reviews: the states their reports ask to be pictured again that had no screen. */
function repairs(): Wanted[] {
  const src = 'I4, repair reports'
  return [
    w('today-held-during', 'organiser', J, 'under way, Priya has sent Olivia £150.00 that waits', ['Priya says they sent you £150.00'], src, { db: 'during' }),
    w('today-held-after', 'organiser', J, 'over, Priya has sent Olivia £150.00 that waits', ['Priya says they sent you £150.00'], src, { now: '2027-02-03T09:30:00.000Z' }),
    w('money-held-spending', 'organiser', `${J}/money`, 'the same: what you paid and owe', [/would go back/i], src),
    w('freeze-step-held', 'organiser', `${J}/money`, 'the freeze step while a payment of theirs waits to be confirmed', [/to confirm the payment/], src),
    w('settle-held-frozen', 'participant', `${J}/money`, 'frozen; the listed payment to Priya waits for Olivia to confirm hers', [/Waits for Olivia to confirm/], src),
    w('profile-delete-held', 'organiser', '/?profile=1', 'deleting the account while a payment to them is not confirmed', [/Confirm the payment \S+ says they sent you on Japow 2027 first/], src),
    w('answer-own-tick-first', 'participant', `${J}?open=question:00000000-0000-4000-8000-000000000305`, 'an own-choice question, saved with nothing ticked', ['Tick what you want first.'], src),
    w('answer-own-saved', 'participant', `${J}?open=question:00000000-0000-4000-8000-000000000305`, 'an own-choice question, answered and unchanged', ['Saved. Change something to save again.'], src),
    w('sign-up-refused-existing', 'anonymous', '/signup?code=LINKCODE1', 'the link was switched off, the account was there already', ['Your account hasn’t changed.'], src),
    w('sign-up-refused-new', 'anonymous', '/signup?code=LINKCODE1', 'the link was used up, the account is new', ['Your account is ready'], src),
    w('settle-frozen-money-after-list', 'participant', `${J}/money`, 'frozen; Marcus says he sent Priya money after the list was made', ["Pay what's listed as it is"], 'RX, review 166'),
    w('settle-reminder-no-details', 'organiser', `${J}/money`, 'the payment details cannot be read: no reminder is written', ["Couldn't load your payment details."], 'RX, review 168'),
    w('leave-held-receiver', 'participant', J, "leaving while a held person's listed payment to them waits", ['Ask Olivia to confirm it.'], 'RX, review 166'),
    w('settle-take-one-off-three', 'organiser', `${J}/money`, "Priya's £30.00 is written down three times: the confirm step", ['The other two stay.', 'keep all three'], 'RZ, triage A2'),
  ]
}

/** Fix round 2: the states asked for by the package reports and the capture's own list. */
function fixRoundTwo(): Wanted[] {
  const src = 'C3, fix round 2'
  const at = (width: number, height: number): Extra => ({ viewport: { width, height } })
  const tokyo = 'Asia/Tokyo'
  return [
    // Money: the three-alike case, no debt at all, and a part payment that waits.
    w('three-money-olivia', 'organiser', `${J}/money`, "Priya's £30.00 is written down three times", ['The three look the same. Did you get one payment or three?', 'Only one arrived'], src),
    w('three-settle-up-olivia', 'organiser', `${J}/money`, "Priya's £30.00 is written down three times", ['The three look the same', 'Only one arrived'], src),
    w('three-today-olivia', 'organiser', J, "Priya's £30.00 is written down three times", [/or three\?/], src),
    w('three-settle-up-marcus', 'marcus', `${J}/money`, 'the same, seen by another organiser', ['Is this one payment or three?'], src),
    w('nodebt-money-priya', 'participant', `${J}/money`, 'nobody owes anything and Priya sent Olivia £40.00', ["You didn't owe anything and sent Olivia £40.00."], src),
    w('nodebt-money-olivia', 'organiser', `${J}/money`, 'nobody owes anything and Priya sent Olivia £40.00', ['Priya says they sent you £40.00'], src),
    w('nodebt-sum-priya', 'participant', `${J}/money`, 'the same, the sum', ['More than you owed'], src),
    w('nodebt-sum-olivia', 'organiser', `${J}/money`, 'the same, the sum', ['Would go back'], src),
    w('waiting-settle-up-olivia', 'organiser', `${J}/money`, '£40.00 of a £100.00 debt waits', ["Check Priya's £40.00 first."], src),
    w('statement-csv-olivia', 'organiser', `${J}/money`, 'Priya has sent £150.00 that waits: the statement', ['Sent to you, not confirmed yet'], src),
    w('settle-methods-scrolled-priya', 'participant', `${J}/money`, 'saved ways to pay, the sheet scrolled', ['Olivia'], src, { keepScroll: true }),
    // An offered place, seen from another zone.
    w('offer-today-tokyo', 'tom', J, 'a place held for Tom, the phone in Tokyo', ["There's a place for you until"], src, { otherPlaces: true, zone: tokyo }),
    w('offer-sheet-tokyo', 'tom', `${J}/people`, 'a place held for Tom, the phone in Tokyo', ['Say by'], src, { otherPlaces: true, zone: tokyo }),
    w('offer-today-take', 'tom', J, 'taking the place from Today', ['The place is yours if you say by'], src, { otherPlaces: true }),
    w('offer-takeback-step', 'organiser', `${J}/people`, 'before an offer is taken back', ['Take the offer back from'], src, { otherPlaces: true }),
    w('offer-takeback-taken', 'organiser', `${J}/people`, 'the place was taken while the step was open', ["They've just taken the place, so there's nothing to take back."], src, { otherPlaces: true }),
    w('receipt-link-deadline', 'anonymous', '/receipt#t=design-token-receipt', 'the emailed link, a trip in Japan seen from London', ['your time (', 'in Tokyo'], src),
    // Dates not decided.
    w('undecided-plan', 'participant', `${J}/plan`, 'the dates are being asked', ['Dates not decided'], src, { absent: ['Day 1'] }),
    w('undecided-money', 'participant', `${J}/money`, 'the dates are being asked', ['Dates not decided'], src),
    w('undecided-people', 'participant', `${J}/people`, 'the dates are being asked', ['Dates not decided'], src),
    w('undecided-join', 'anonymous', '/join/LINKCODE1', 'the dates are being asked', ['Dates not decided yet'], src),
    w('undecided-reply', 'newcomer', `${J}?open=rsvp`, 'the dates are being asked, a reply to change', ["The dates aren't decided yet"], src),
    // A saved copy, five tabs, reopened after more than a minute.
    w('offline-saved-people', 'participant', `${J}/people`, 'opened once, then no signal', ['No signal. This is your saved copy from 09:12.'], src, { db: 'during', now: '2027-01-25T09:12:00.000Z' }),
    // The join page with a long message.
    w('join-long-folded-664', 'anonymous', '/join/LINKCODE1', 'a long message, a short phone', ['Read more', 'Join this trip'], src, at(390, 664)),
    w('join-long-folded-568', 'anonymous', '/join/LINKCODE1', 'a long message, a small phone', ['Read more', 'Join this trip'], src, at(320, 568)),
    w('join-long-open-844', 'anonymous', '/join/LINKCODE1', 'a long message, opened', ['say so and we will work out a fair share', 'Join this trip'], src),
    w('join-long-open-664', 'anonymous', '/join/LINKCODE1', 'a long message, opened, a short phone', ['say so and we will work out a fair share', 'Join this trip'], src, at(390, 664)),
    w('join-long-open-568', 'anonymous', '/join/LINKCODE1', 'a long message, opened, a small phone', ['say so and we will work out a fair share', 'Join this trip'], src, at(320, 568)),
    // Travel.
    w('travel-you-arrive', 'participant', J, 'two weeks before, Priya arrives a day early', ['You arrive on'], src, { now: '2027-01-12T09:30:00.000Z' }),
    w('travel-before-moved-start', 'participant', J, 'travel 15 days before the start', ['Your travel is down for'], src),
    // Messages with a private to-do.
    w('message-remind-private', 'organiser', `${J}?tab=console`, 'a reminder to somebody with a passport to-do', [/best done in the app/], src),
    w('message-group-private', 'organiser', `${J}?tab=console`, 'one message to the group about the passport to-do', ["The message doesn't name anybody."], src),
    // People and organiser.
    w('people-sheet-owes', 'organiser', `${J}/people`, 'somebody who owes money', [/still has £/, 'Open Settle up'], src),
    w('organise-finished-to-pay', 'organiser', `${J}?tab=console`, 'the trip is over and money is owed', [/(person has|people have) something to pay/], src, { now: '2027-02-03T09:30:00.000Z' }),
    // Getting in.
    w('profile-emails-no-trips', 'emptyuser', '/?profile=emails', 'the settings cannot be read, no trips', ['Try again later.'], src),
    w('admin-one-to-check', 'organiser', '/admin', 'one health check to look at', ['1 to check'], src),
    w('sign-up-had-account', 'anonymous', '/signup?code=LINKCODE1', 'the address already had a confirmed account', ['You already had an account'], src),
    w('unsubscribe-one-trip', 'anonymous', '/unsubscribe#t=design-token-unsubscribe', 'the link for one trip', ['Stop reminders about'], src),
    // The assistant.
    w('ask-what-you-had', 'participant', J, 'the assistant proposes what Priya had', ['What you had', 'Put you down for'], src),
    w('ask-reply-so-far', 'newcomer', J, 'the assistant proposes "not sure yet", a limit on places', ['Your reply so far', 'If the places fill up'], src, { otherPlaces: true }),
    // Receipts.
    w('claim-closed-early', 'participant', '/claim/JAPOWDINE', 'the payer closed it before the reply-by time', ['closed this on'], src),
    w('money-part-picked', 'participant', `${J}/money`, 'a receipt with service, picked in part', [/of ¥[\d,]+ picked/], src),
    w('money-read-part-picked', 'participant', `${J}/money?expense=00000000-0000-4000-8000-000000000402`, 'that receipt opened', ['Service or rounding, on no item'], src),
    // The form.
    w('form-trip-date', 'participant', `${J}/money`, 'the phone is in Los Angeles, a day behind the trip', ['Add expense'], src, { now: '2027-01-07T20:00:00.000Z', zone: 'America/Los_Angeles' }),
    w('form-save-failed', 'organiser', `${J}/money`, 'the server refuses the save', ["Couldn't save the expense"], src),
    w('form-scrolled-40', 'organiser', `${J}/money`, 'the form, its sheet scrolled by 40px', ['Amount'], src, { keepScroll: true, viewport: { width: 390, height: 664 } }),
    w('form-tapped-incomplete', 'organiser', `${J}/money`, 'the filled button tapped with nothing typed', ['Enter an amount'], src, { keepScroll: true }),
    w('note-server-failure', 'organiser', J, 'the server fails while a note is posted', ["Couldn't post note"], src),
    // Short and large.
    w('good-to-have-320', 'participant', J, 'under way, two codes, a small phone', ['Good to have'], src, { db: 'during', viewport: { width: 320, height: 568 } }),
    w('todos-was-due', 'participant', `${J}?open=todos-all`, 'every to-do, some past their date', ['Was due'], src, { now: '2027-01-15T09:30:00.000Z' }),
    w('confirm-server-failure', 'organiser', `${J}/money`, 'the server fails while a payment is confirmed', ["it's our side, not you"], src),
    w('decided-lost', 'participant', `${J}?open=question:${'00000000-0000-4000-8000-000000000302'}`, 'the group chose what Priya had not picked', ['The group chose'], src),
  ]
}

/** Priya owes Olivia £100.00, and then something awkward. One entry for each state, person and place. */
function hardStates(): Wanted[] {
  const states = [
    { key: 'reverse', data: 'Olivia has sent Priya £40.00 that waits', words: { priya: '£140.00', olivia: '£140.00' } },
    { key: 'too-much', data: 'Priya has sent £150.00 that waits', words: { priya: '£50.00', olivia: '£50.00' } },
    { key: 'look-alike', data: "Priya's £30.00 is written down twice", words: { priya: '£70.00', olivia: '£70.00' } },
  ] as const
  const places = [
    { key: 'money', url: `${J}/money` },
    { key: 'sum', url: `${J}/money` },
    { key: 'settle-up', url: `${J}/money` },
    { key: 'today', url: J },
    { key: 'statement', url: `${J}/money` },
  ] as const
  return states.flatMap((s) =>
    (['priya', 'olivia'] as const).flatMap((who) =>
      // before the trip, Today says to somebody who owes only because of money not yet confirmed what there is to confirm, never "You owe £50.00"
      places.map((p) => w(`hard-${s.key}-${p.key}-${who}`, who === 'priya' ? 'participant' : 'organiser', p.url, s.data, [s.key === 'too-much' && who === 'olivia' && p.key === 'today' ? 'Priya says they sent you £150.00' : s.words[who]], 'W8 item 3, 124 W1, W2'))
    )
  )
}

export const numberOf = (index: number) => 148 + index
