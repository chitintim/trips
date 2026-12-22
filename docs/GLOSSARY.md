# Glossary: the one word for each thing

Every string a person reads in the app (buttons, headings, toasts, emails, assistant replies, `aria-label`s) uses the term in the left column. The right column lists the words it replaces; when you touch a string that uses one of them, change it.

- **Spelling is British** in everything people read: organiser, itemised, organise, cancelled, colour, favourite.
- **Code identifiers do not change.** The database enum stays `organizer`, files stay `organizer/...`, `Itemized` in a type name stays. Only the words on screen change. (`organiserSummaryModel` style names are fine either way.)
- The product model ([PRODUCT_MODEL.md](PRODUCT_MODEL.md)) explains how these things behave; this page only fixes the words.
- `scripts/check-copy.mjs` (run by `npm run lint:ci`, so a hit fails CI) looks for the "replaces" words in strings. If a word in the right column is correct in a particular sentence (for example "poll" in a quote from a person), end that line with `// copy-ok` and say why.

## People and roles

| Use | Instead of | Notes |
|---|---|---|
| **organiser** | organizer, trip runner, admin (when you mean a trip organiser), host | Badge: "Organiser". The site-wide admin is "admin" and appears only on admin screens. |
| **person** / **people** | participant(s), attendee(s), user(s), member(s), guest, friend | "Who's coming" is the heading for the list; "N people" for counts. Admin screens may say "Users". |
| **Add a person** | Add participant, Add Participant, Invite (as a button on the People space) | "Invite" is only the verb inside an invitation flow ("Send invitation"). |
| **Deleted member** | Former account, anonymous, removed user | Someone whose account was deleted. Shown on the records that already hold them; never offered for anything new. "Former member" is only the fallback for a person the app cannot name at all. |
| **Your travel** | Travel details, Your travel details, Travel info | Everywhere: the card, the screen, the button ("Add your travel"), deep link labels. |

## Questions, answers, options

| Use | Instead of | Notes |
|---|---|---|
| **question** | poll, decision (as the thing), vote (as the thing), proposal (for a question) | "Ask the group a question". "Group choice" and "Own choice" are the two kinds. |
| **answer** (noun and verb) | vote, ballot, "cast your vote" | "Needs your answer", "Answered". "Vote" may stay only where the app literally counts votes in a tally label ("3 answers" is preferred). |
| **Decided** / **Open** | Closed, Resolved, Finished (for a question) | A question with no winner and a closed deadline reads "Closed with no answer" in both places it appears. |
| **option** | choice, candidate, alternative | A possible answer inside a question. |
| **idea** | option (when it has no question), wish | Something on the Ideas list that is not yet a question. |
| **suggestion** | proposal, request | Only what a person who does not run the trip adds ("Suggest an option", "Your suggestion"). |
| **suggested change** | proposal, AI proposal, malformed (never show) | What the assistant puts on a card for you to confirm. |
| **Booked** | Reserved, Paid (as a booking status) | Verb: "Mark booked". |

## Things to do

| Use | Instead of | Notes |
|---|---|---|
| **to-do** | task, action, checklist item, chore | "Your to-dos", "Shared to-dos", "New to-do". The header count says "3 to-dos". |
| **bring list** | packing list, packing & bring-list | Things to bring. |
| **RSVP words** | | Prompt "Are you coming?"; buttons **I'm in**, **Not sure yet**, **Can't make it**; chips Going, Not sure, Not going, No reply yet, Waitlist. Do not use "Confirmed" for a person's reply. |
| **Reminders** | chase, auto-chase, nudge (in UI) | "Reminder emails", "Send a reminder". `chase_settings` stays in code. |
| **Waiting on** | Trip actions, Console | The organiser's list of who still owes what. |
| **Organiser tools** | Organizer console, Console, Open console | The organiser's screen. |

## Plan and trip

| Use | Instead of | Notes |
|---|---|---|
| **Plan** | itinerary, timeline, schedule | Days view stays "Days". "Add to plan", "Put it on the plan". |
| **Trip stages** | | Who's coming, Planning, Ready to go, On the trip, Finished. The same five everywhere (create wizard, edit, badges). Timing badge: "Happening now" (lower-case n). |
| **Notes** | Announcements (inside a trip), Post (as a noun) | The site-wide popup from the admin is an "Announcement" and only that. |
| **Recap** | Retrospective, Trip recap | |

## Money

| Use | Instead of | Notes |
|---|---|---|
| **expense** | cost (for money spent), bill, spending | "Add expense". "Cost" is only for estimates ("Your cost", "Rough cost"). |
| **receipt** | | The photo or PDF. "Scan a receipt". |
| **itemise** / **itemised** | itemize, itemized | "Itemise this receipt", "Itemised expense". |
| **Who had what** | Claim items, Edit claims, claim yours, tagged | The screen where people say which lines were theirs. Buttons today: "I had some of this too", "Not mine". |
| **leftovers** | unclaimed, the rest | What nobody claimed. Button: "Share the leftovers". |
| **Settle up** | Settle, Settlement (as a screen name) | The screen and the button. `settlement` stays in code. |
| **balances** | frozen balances (as a heading), locked, closed | Only the state: "Balances are frozen" / "Balances are final". Action: "Freeze balances". |
| **payment** | transfer, settlement (to a person) | Money moving between two people. "Record a payment", "Payment details". |
| **Received** | Confirmed (for a payment), Paid and received | Status of a payment the other person has confirmed. "Mark paid" and "Confirm received" stay as the two buttons. |
| **Your share** | My spending | Only once the trip's costs are final. Before that: "Your cost". |

## The assistant

| Use | Instead of | Notes |
|---|---|---|
| **Assistant** (noun) | Trip assistant, AI, Ask AI, chatbot, bot | The sheet title, the settings, the admin tab and the organiser menu item all say "Assistant". |
| **Ask** (the button verb) | Ask AI, Ask the trip assistant | Header button "Ask"; the tooltip reads "Ask the assistant". |
| **Organise with AI** | Organize, Reorganize with AI, Reorganise | One label for first run and repeat runs. "AI" appears in this button and in nothing else. |
| **Ask the group** | | A different feature (creating a question). Do not use it for the assistant. |
| **Earlier group chat** | | The old shared chat, read only. |

## App

| Use | Instead of | Notes |
|---|---|---|
| **Trips** | Tim's Trip Planner, Trip Planner (in the app) | The app: header, manifest and home-screen name, page title and public pages. |
| **Tim's Trip Planner** | Trips (in email) | EMAIL only: the sender name and the header and footer brand line (`BRAND_NAME` in `supabase/functions/_shared/emailTemplate.ts`). The owner's decision; `scripts/check-copy.mjs` checks both names. |

## Style rules

- **Sentence case** for every button, heading, title and menu item: "Save changes", "Add person", not "Save Changes". Proper nouns keep their capitals.
- **Plus glyph:** an "add" button that is only an icon uses `+`. A button with text does not repeat it ("Add option", not "+ Add option").
- **Close and Cancel:** a view sheet (read only, or saved as you go) has **Close**. A form with unsaved input has **Cancel** and a save button named for what it does ("Save", "Add", "Send").
- **Errors:** "Couldn't save the expense. Try again." Say what failed, then what to do. Never "Could not", "Failed to", "Unexpected error", "Something went wrong", "malformed", and never a raw message from the database or the network. Where the reason helps, put it after: "Couldn't save the expense. Check your connection and try again."
- **Success:** the past tense and the thing ("Expense saved"). No exclamation marks, no "Got it!".
- **Dashes:** a spaced dash ( – ) in titles, never a spaced hyphen ( - ).
- **Dates and money:** British day-first dates ("3 Jan"), amounts through `formatMoney` only.
- **Status words:** never show a stored status key (`gathering_interest`, `confirmed`). Map it to the words above.
- **Emoji** never carry meaning on their own. A label a screen reader reads has words.

## Adding a term

Add the row here in the same change as the string. Pick the word people already use when they talk about the trip, check it is not already a row, and list every word you are retiring.
