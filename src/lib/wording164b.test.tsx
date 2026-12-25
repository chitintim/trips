// @vitest-environment happy-dom
/** The sentences the wording review (164) found false in some state, outside the money repairs: each in the state it was false in. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { reminderMessage } from '../features/organizer/lib/reminderText'
import type { Blocker } from '../features/organizer/lib/blockers'
import { ClosingCard } from '../features/expenses/settle-up/view/ClosingCard'
import { FreezeStep } from '../features/expenses/settle-up/view/FreezeStep'
import { PaidVsOwedChart } from '../features/expenses/my-spending/PaidVsOwedChart'
import { ARCHIVED_BANNER } from '../features/trip-lifecycle/lib/tripWritable'
import { lateReplyNote } from '../features/people/lib/rsvpTerms'
import { buildYourCostView } from '../features/today/lib/yourCostView'
import { computeStageSuggestion } from '../features/today/lib/stageSuggestions'

afterEach(cleanup)
const ctx = { firstName: 'Priya', tripName: 'Japow 2027', tripId: 't1', today: '2027-01-01', zone: 'Asia/Tokyo' }
const thing = (label: string) => ({ kind: 'task', label, userId: 'p', entityId: 'x' }) as unknown as Blocker

describe('M2: a reminder from one row', () => {
  it.each(['Bring the skis', 'Send your passport number'])('says "one thing left" only when it is the only one (%s)', (label) => {
    expect(reminderMessage([thing(label)], ctx)).not.toContain('one thing left')
    expect(reminderMessage([thing(label)], ctx)).toContain('something on your list for Japow 2027')
    expect(reminderMessage([thing(label)], { ...ctx, onlyThing: true })).toContain('one thing left')
  })
})

describe('M7: what each person paid, and their share', () => {
  it('labels the second figure as the share, never as owed', () => {
    const { container } = render(<PaidVsOwedChart entries={[{ userId: 'p', name: 'Priya', paidMajor: 10, owedMajor: 30 }]} currency="GBP" />)
    expect(container.textContent).toContain('Share')
    expect(container.textContent).not.toContain('Owed')
  })
})

describe('M8: the closing checklist', () => {
  const card = (receiptsLeft: number, frozen: boolean) =>
    render(
      <MemoryRouter>
        <ClosingCard receiptsLeft={receiptsLeft} firstClaimCode={null} frozen={frozen} freeze={null} paymentsDone={0} paymentsTotal={1} />
      </MemoryRouter>
    ).container.textContent!
  it('reads a step not done as a thing to do', () => {
    const said = card(2, false)
    expect(said).toContain('1 Everybody picks what they had2 left')
    expect(said).toContain('2 Freeze balances')
    expect(said).not.toMatch(/has picked|Balances are frozen|So the amounts stay put/)
  })
  it('reads a finished step as done', () => {
    const said = card(0, true)
    expect(said).toContain('1 Everybody has picked what they hadDone')
    expect(said).toContain('2 Balances are frozenDone')
  })
})

describe('M9: an archived trip', () => {
  it('does not say nothing can be changed, since a payment sent can still be confirmed', () => {
    expect(ARCHIVED_BANNER).not.toContain('nothing can be changed')
    expect(ARCHIVED_BANNER).toContain('A payment already sent can still be confirmed.')
  })
})

describe('M11: the line under a reply-by day', () => {
  const at = { confirmed: false, organiser: false, free: 2 }
  it('is not said to somebody who is going, or when there is no place to hold', () => {
    expect(lateReplyNote({ ...at, confirmed: true })).toBeNull()
    expect(lateReplyNote({ ...at, free: 0 })).toBeNull()
    expect(lateReplyNote({ ...at, free: null })).toBeNull()
  })
  it('says it to somebody who has not said they are in while places are free', () => {
    expect(lateReplyNote(at)).toBe("You can still reply after that, but we can't hold a place for you.")
  })
  it('tells an organiser who is going what happens to late replies', () => {
    expect(lateReplyNote({ confirmed: true, organiser: true, free: 2 })).toBe("Replies are still taken after that, but places aren't held for late ones.")
  })
})

describe('M13: a move nobody can see is not offered', () => {
  const input = { storedStatus: 'gathering_interest', effectiveStage: 'gathering_interest', confirmationEnabled: true, standings: [], bookingCount: 0 } as const
  it('offers no move from "Who\'s coming" to "Who\'s coming"', () => {
    expect(computeStageSuggestion({ ...input, standings: [] })).toBeNull()
  })
  it('still offers planning once everybody has answered, from either stored word', () => {
    const standings = [{ kind: 'going', status: 'confirmed', blocksBooking: false, placeHeld: false }] as never
    expect(computeStageSuggestion({ ...input, standings })?.to).toBe('booking_details')
  })
})

describe('M14: more payments only when there are more', () => {
  const rows = (n: number, from = 'a') => Array.from({ length: n }, (_, i) => ({ from: `${from}${i}`, to: 'z', amount: 5, fromName: 'A', toName: 'Z' }))
  const said = (paybacks: number) => {
    render(<FreezeStep onClose={vi.fn()} listFor={(fewest) => (fewest ? rows(2) : rows(paybacks, 'b'))} currency="GBP" viewerId="z" nameOf={(id) => id} freezing={false} blocked={null} onFreeze={vi.fn()} held={new Set()} settlements={[]} />)
    return document.body.textContent!
  }
  it('leaves it out when both ways make the same number', () => {
    expect(said(2)).toContain('Each person pays whoever paid for them. Easier to follow.')
    expect(said(2)).not.toContain('More payments')
  })
  it('says it when there are more', () => {
    expect(said(3)).toContain('Easier to follow. More payments.')
  })
})

describe('M10: nothing of theirs is priced, while something is', () => {
  const model = (notShared: boolean, viewerReply: string) =>
    ({ currency: 'GBP', lines: notShared ? [{ id: 'q', label: 'Villa', notShared: true, low: 500, kind: 'question', dividedByHeadcount: false }] : [], expenseShares: [], missingRates: [], expensesMissingRate: [], failedLines: [], alreadySpent: null, headcount: 4, headcountNoun: 'going', notIncluded: [], optionalNotChosen: 0, mode: 'estimate', share: null, note: null, emptyReason: null, viewerReply, isEmpty: !notShared, totals: { text: '' } }) as never
  it.each(['coming', 'maybe', 'no_reply'])('does not say nothing is priced (%s)', (reply) => {
    const view = buildYourCostView(model(true, reply))
    expect(view.empty?.title).toBe('Nothing of yours yet')
    expect(view.empty?.body).toContain("What's already priced isn't split with you so far.")
    expect(view.empty?.body).not.toContain('once accommodation has a price')
  })
  it('keeps "Nothing is priced yet" for a trip with no price at all', () => {
    expect(buildYourCostView(model(false, 'coming')).empty?.title).toBe('Nothing is priced yet')
  })
})
