// @vitest-environment happy-dom
/**
 * Review 175: what is said around the gate. M1 "How this adds up" said "There's nothing left to pay" about an amount on hold; M2 a difference line
 * left out money already recorded; S2 somebody who had answered was asked again; the exports read as "to pay now".
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { MoneyPositionHeader } from './money-space/MoneyPositionHeader'
import { pendingDifference, pendingStand } from './settle-up/pendingDifference'
import { buildSettlementSummaryCsv } from './lib/csvExport'
import { payGate } from '../../lib/money/payGate'
import { holdWords } from '../../lib/money/positionWords'
import { positions, type PositionInput } from '../../lib/money/position'
import { toMinorUnits } from '../../lib/money/minorUnits'
import type { Settlement } from '../../lib/queries/useSettlements'
import type { ExpenseWithDetails } from '../../lib/queries/useExpenses'

afterEach(cleanup)

const IDS = ['olivia', 'priya', 'tom']
const NAMES: Record<string, string> = { olivia: 'Olivia', priya: 'Priya', tom: 'Tom' }
const people = IDS.map((id) => ({ user_id: id, role: id === 'priya' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${NAMES[id]} Person` } }))
const spent = (id: string, payer: string, shares: Array<[string, number]>) =>
  ({ id, trip_id: 't', description: id, amount: shares.reduce((s, [, n]) => s + n, 0), currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: shares.map(([user_id, amount]) => ({ user_id, amount })) }) as unknown as ExpenseWithDetails
const pay = (id: string, from: string, to: string, amount: number, status = 'marked_paid', over: Record<string, unknown> = {}) =>
  ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: `2027-03-08T00:00:0${id.length % 10}Z`, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null, ...over }) as unknown as Settlement

/** Olivia owes Priya £60; Tom's £40 is written down twice. Frozen: Olivia is listed to pay £100 and has sent £10 twice. */
const THEIRS = { frozen: false, expenses: [spent('e1', 'priya', [['olivia', 60], ['tom', 40], ['priya', 60]])], settlements: [pay('a', 'tom', 'priya', 40), pay('b', 'tom', 'priya', 40)] }
const OWN = { frozen: true, expenses: [spent('e1', 'priya', [['olivia', 100], ['priya', 100]])], settlements: [pay('l', 'olivia', 'priya', 100, 'suggested'), pay('a', 'olivia', 'priya', 10), pay('b', 'olivia', 'priya', 10)] }

function openSum(scene: typeof THEIRS, me: string) {
  render(
    <MemoryRouter>
      <MoneyPositionHeader expenses={scene.expenses} settlements={scene.settlements} carryovers={[]} participants={people as never} allParticipants={people as never} currentUserId={me} baseCurrency="GBP" frozen={scene.frozen} onSettleUp={() => {}} onSeeMyBreakdown={() => {}} onRecordPayment={null} />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('How this adds up'))
  fireEvent.click(screen.getByRole('button', { name: /Between you and each person/ }))
  return document.body.textContent!
}

describe('“How this adds up” with a payment on hold (M1)', () => {
  it.each([
    ['somebody else’s doubled payment, the payer', THEIRS, 'olivia', 'You pay Priya', '£60.00'],
    ['somebody else’s doubled payment, the person paid', THEIRS, 'priya', 'Olivia pays you', '£60.00'],
    ['their own doubled payment, the payer', OWN, 'olivia', 'You pay Priya', '£100.00'],
    ['their own doubled payment, the person paid', OWN, 'priya', 'Olivia pays you', '£100.00'],
  ])('%s: the amount keeps its line, said to be on hold, and nothing says it is paid', (_name, scene, me, title, amount) => {
    const said = openSum(scene, me)
    expect(said).not.toContain('nothing left to pay')
    expect(said).toContain('To settle up')
    expect(said).toContain(`${title}On hold while a payment is checked${amount}`)
    expect(said).toContain(`${title.replace(/^You/, 'you')} ${amount}, on hold while a payment is checked`)
  })

  it('“nothing left to pay” is said where the gate says nothing and nobody is waiting on anybody', () => {
    const square = { frozen: false, expenses: [spent('e1', 'priya', [['olivia', 60]])], settlements: [pay('c', 'olivia', 'priya', 60, 'confirmed')] }
    render(<MemoryRouter><MoneyPositionHeader expenses={square.expenses} settlements={square.settlements} carryovers={[]} participants={people as never} allParticipants={people as never} currentUserId="olivia" baseCurrency="GBP" onSettleUp={() => {}} onSeeMyBreakdown={() => {}} onRecordPayment={null} /></MemoryRouter>)
    expect(document.body.textContent).not.toContain('on hold')
  })
})

function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 48271) % 2147483647
    return s % n
  }
}

describe('the difference line (M2)', () => {
  it('the reviewer’s case: £100 recorded for somebody who had sent £10 twice', () => {
    const rows = [pay('r', 'olivia', 'priya', 100, 'marked_paid'), pay('a', 'olivia', 'priya', 10), pay('b', 'olivia', 'priya', 10)]
    const input: PositionInput = { expenses: OWN.expenses, settlements: rows, participantIds: IDS, baseCurrency: 'GBP', frozen: true }
    const said = pendingDifference({ payerName: 'Olivia', receiverName: 'Priya', paid: 10, suggested: 100, currency: 'GBP', group: { count: 2, counted: 1, received: false }, stand: pendingStand(input, 'olivia', 'priya') })
    expect(said.text).toBe('Olivia owed Priya £100.00. Only one of these two £10.00 payments is counted. With £110.00 sent in all, £10.00 would go back.')
  })

  it('its number is always what was owed less what is counted, by the position rule', () => {
    const seen: Record<string, number> = {}
    for (let seed = 1; seed <= 3000; seed++) {
      const r = random(seed * 11 + 5)
      const expenses = [spent('e1', 'priya', [['olivia', 10 * (1 + r(20))], ['priya', 10]]), ...(r(3) === 0 ? [spent('e2', 'tom', [['olivia', 10 * (1 + r(10))]])] : [])]
      const rows: Settlement[] = []
      const amounts = [10, 10, 100, 10 * (1 + r(30))]
      for (let i = 0; i < 1 + r(4); i++) rows.push(pay(`p${i}`.padEnd(2 + i, 'x'), 'olivia', r(5) === 0 ? 'tom' : 'priya', amounts[r(4)]!, r(5) === 0 ? 'confirmed' : 'marked_paid'))
      if (r(6) === 0) rows.push(pay('inward', 'tom', 'olivia', 10))
      const input: PositionInput = { expenses, settlements: rows, participantIds: IDS, baseCurrency: 'GBP' }
      const now = positions(input).get('olivia')!
      const without = positions({ ...input, settlements: rows.filter((s) => !(s.from_user_id === 'olivia' && s.status === 'marked_paid')) }).get('olivia')!
      for (const row of rows.filter((s) => s.from_user_id === 'olivia' && s.status === 'marked_paid')) {
        const alike = rows.filter((s) => s.to_user_id === row.to_user_id && s.from_user_id === 'olivia' && s.amount === row.amount)
        const received = alike.some((s) => s.status === 'confirmed')
        const group = alike.length > 1 ? { count: alike.length, counted: alike.filter((s) => s.status === 'confirmed').length || 1, received } : undefined
        const stand = pendingStand(input, 'olivia', row.to_user_id)
        const text = pendingDifference({ payerName: 'Olivia', receiverName: NAMES[row.to_user_id]!, paid: Number(row.amount), suggested: stand.pair, currency: 'GBP', group, stand }).text
        if (/wasn't expecting/.test(text)) {
          seen.unexpected = (seen.unexpected ?? 0) + 1
          expect(stand.pair < 0.01 || without >= 0, text).toBe(true)
          continue
        }
        const figure = (re: RegExp) => {
          const m = re.exec(text)
          return m ? toMinorUnits(Number(m[1]!.replace(/,/g, '')), 'GBP') : null
        }
        const left = figure(/£([\d,.]+\d) is left/)
        const back = figure(/£([\d,.]+\d) would go back/) ?? figure(/£([\d,.]+\d) more than needed/)
        const still = figure(/still owes \w+ £([\d,.]+\d)/) ?? figure(/still owes £([\d,.]+\d) in all/)
        const lead = figure(/owed (?:\w+ )?£([\d,.]+\d)/)
        if (lead !== null) expect(lead, `seed ${seed}: ${text}`).toBe(-without)
        if (left !== null) expect(left, `seed ${seed}: ${text}`).toBe(-now)
        if (back !== null) expect(back, `seed ${seed}: ${text}`).toBe(now)
        if (still !== null) expect(still, `seed ${seed}: ${text}`).toBe(-now)
        if (/covers (it|that)/.test(text)) expect(now, `seed ${seed}: ${text}`).toBe(0)
        expect([left, back, still].some((x) => x !== null) || /covers (it|that)/.test(text), `seed ${seed}: ${text}`).toBe(true)
        for (const k of [left !== null && 'left', back !== null && 'back', still !== null && 'still', / in all/.test(text) && 'in all'].filter(Boolean) as string[]) seen[k] = (seen[k] ?? 0) + 1
      }
    }
    for (const k of ['left', 'back', 'still', 'in all', 'unexpected']) expect(seen[k] ?? 0, k).toBeGreaterThan(20)
  })
})

describe('somebody who has answered is not asked again (S2)', () => {
  // Priya owes money on and Tom's two payments to her are one of the things her own figure depends on
  const scene = (disputed: boolean) => {
    const at = disputed ? { receipt_disputed_at: '2027-03-09T00:00:00Z' } : {}
    return { count: 2, minor: 4000, currency: 'GBP', from: 'tom', to: 'priya', disputed: !!at.receipt_disputed_at }
  }
  const name = (id: string) => NAMES[id]!
  it('the person asked, before and after', () => {
    expect(holdWords(scene(false), 'priya', 'priya', name)).toBe("Tom's two £40.00 payments to you look the same, so hold off paying until you've said how many arrived.")
    expect(holdWords(scene(true), 'priya', 'priya', name)).toBe("You've said a payment from Tom hasn't arrived, so hold off paying. Tom takes it back or asks you to check again, and there's nothing for you to do until then.")
  })
  it('somebody else’s row, read by the person asked and by others', () => {
    expect(holdWords(scene(true), 'olivia', 'priya', name)).toBe("Tom's two £40.00 payments to you look the same, so this one waits. Tom sorts that out now.")
    expect(holdWords(scene(true), 'olivia', 'olivia', name)).toBe("Tom's two £40.00 payments to Priya look the same, so hold off paying. Tom sorts that out, and there's nothing for you to do until then.")
  })
})

describe('the settlement export says what the screen says (item 6)', () => {
  it('marks a listed payment that is held or on hold', () => {
    const gateOf = (id: string) => payGate({ expenses: OWN.expenses, settlements: OWN.settlements, participantIds: IDS, baseCurrency: 'GBP', frozen: true }, id)
    const csv = buildSettlementSummaryCsv(OWN.settlements, (id) => NAMES[id]!, gateOf)
    expect(csv).toContain('Olivia,Priya,100,GBP,On hold while a payment is checked,')
    expect(csv).not.toContain(',Suggested,')
    const held = { expenses: [], settlements: [pay('l', 'olivia', 'priya', 50, 'suggested'), pay('w', 'priya', 'olivia', 150)], participantIds: IDS, baseCurrency: 'GBP', frozen: true }
    expect(buildSettlementSummaryCsv(held.settlements, (id) => NAMES[id]!, (id) => payGate(held, id))).toContain('Olivia,Priya,50,GBP,Nothing to pay until a payment is confirmed,')
  })
})
