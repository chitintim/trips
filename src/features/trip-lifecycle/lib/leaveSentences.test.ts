import { describe, expect, it } from 'vitest'
import { archiveLines, blockerSentences, sentBy, type LeaveBlocker } from './lifecycle'
import { settleRows } from '../../people/lib/settleRows'
import { evaluateRemovalGuard } from '../../people/lib/removalGuard'
import { removalReason } from '../../people/lib/removalReason'
import { computeRemainingSuggestions } from '../../expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../expenses/settle-up/settleUpPeople'
import { heldIsDisputed, paymentWaitingFor } from '../../expenses/lib/heldWords'
import { heldPayers, positions } from '../../../lib/money/position'
import { computeBalances } from '../../expenses/lib/balances'

const person = (id: string) => ({ user_id: id, active: true, role: 'participant', user: { id, full_name: id[0]!.toUpperCase() + id.slice(1) } })
const nameOf = (id: string) => person(id).user.full_name
const row = (id: string, from: string, to: string, status: string, amount: number, at: string, disputed = false) => ({
  id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, receipt_disputed_at: disputed ? at : null,
})
const expense = (id: string, amount: number, paid_by: string, splits: Array<[string, number]>) => ({
  id, trip_id: 't', description: 'Cabin', amount, currency: 'GBP', fx_rate: null, paid_by, status: null, ai_parsed: false, payment_date: '2027-01-01', line_items: [], claims: [],
  splits: splits.map(([user_id, a]) => ({ user_id, amount: a })),
})

/** What the sheet is given: the database's blockers (supabase `_leave_blockers`), Settle up's rows, positions and who is held. */
function sheet(ids: string[], expenses: never[], settlements: Array<ReturnType<typeof row>>, frozen: boolean, me: string) {
  const all = ids.map(person) as never[]
  const input = { expenses, settlements: settlements as never, participantIds: ids, baseCurrency: 'GBP', carryovers: [], frozen }
  const held = heldPayers(input)
  const stands = positions(input)
  const rows = settleRows({ expenses, settlements: settlements as never, carryovers: [], active: all, all, baseCurrency: 'GBP', frozen })
  const balances = [...stands].map(([userId, netBalanceMinor]) => ({ userId, netBalanceMinor, name: nameOf(userId) }))
  const blockers: LeaveBlocker[] = settlements
    .filter((s) => (s.from_user_id === me || s.to_user_id === me) && s.status !== 'confirmed')
    .map((s) => ({ code: 'open_payment', direction: s.from_user_id === me ? 'pay' : 'receive', other_name: nameOf(s.from_user_id === me ? s.to_user_id : s.from_user_id), amount: s.amount, currency: 'GBP', status: s.status }))
  const ledger = computeBalances(expenses, settlements as never, ids, 'GBP', []).balances.find((b) => b.userId === me)!.netBalanceMinor
  if (Math.abs(ledger) > 1) blockers.push({ code: 'balance', net_minor: ledger, currency: 'GBP' })
  const said = blockerSentences(blockers, balances, me, rows, { ids: held, disputed: heldIsDisputed(settlements, me), disputedIds: new Set([...held].filter((id) => heldIsDisputed(settlements, id))), sentByMe: sentBy(settlements, me, 'GBP') })
  return { said, held, stands, rows, input }
}

describe('whose payment the held person has to confirm (triage A6)', () => {
  const ids = ['ben', 'anna', 'cal']
  const expenses = [expense('e', 100, 'ben', [['cal', 100]])] as never[]
  const list = (disputed: boolean) => [row('w', 'ben', 'anna', 'marked_paid', 150, '2027-01-02T00:00:00Z', disputed), row('l', 'anna', 'ben', 'suggested', 50, '2027-01-03T00:00:00Z')]

  it('is said to be the reader’s own, with its amount', () => {
    expect(sheet(ids, expenses, list(false), true, 'ben').said).toContain("Anna is listed to pay you £50.00, once they've confirmed the £150.00 you sent them. Ask Anna to confirm it.")
    expect(sheet(ids, expenses, list(true), true, 'ben').said).toContain("Anna is listed to pay you £50.00, but says the £150.00 you sent them hasn't arrived. It needs sorting out first.")
  })
})

describe('leaving while a listed payer is held, with an equal split (review 170 MF1)', () => {
  const ids = ['ben', 'anna', 'cal', 'dee']
  const expenses = [expense('e', 100, 'ben', [['cal', 50], ['dee', 50]])] as never[]
  const list = [row('w', 'dee', 'anna', 'marked_paid', 50, '2027-01-02T00:00:00Z'), row('l1', 'anna', 'ben', 'suggested', 50, '2027-01-03T00:00:00Z'), row('l2', 'cal', 'ben', 'suggested', 50, '2027-01-03T00:00:00Z')]

  it('asks only the held person to confirm, and says the other is due to pay, once', () => {
    const { said, held } = sheet(ids, expenses, list, true, 'ben')
    expect([...held]).toEqual(['anna'])
    expect(said).toEqual([
      "Anna is listed to pay you £50.00, once they've confirmed a payment sent to them. Ask Anna to confirm it.",
      'Cal is due to pay you £50.00. Settle up first.',
    ])
  })
})

let seed = 11
const rnd = (n: number) => {
  seed = (seed * 48271) % 2147483647
  return seed % n
}
const P = ['ann', 'ben', 'cal', 'dee']

function randomTrip() {
  const expenses = Array.from({ length: 1 + rnd(3) }, (_, i) => {
    const each = (1 + rnd(3)) * 10
    const who = P.filter(() => rnd(2))
    if (!who.length) who.push('ann')
    return expense('e' + i, each * who.length, P[rnd(4)]!, who.map((u) => [u, each]))
  }) as never[]
  const paid = Array.from({ length: rnd(3) }, (_, i) => {
    const from = P[rnd(4)]!
    const to = P.filter((p) => p !== from)[rnd(3)]!
    return row('s' + i, from, to, rnd(3) ? 'marked_paid' : 'confirmed', (1 + rnd(4)) * 10, `2027-01-0${1 + i}T00:00:00Z`, !rnd(6))
  })
  const frozen = rnd(3) > 0
  if (!frozen) return { expenses, settlements: paid, frozen }
  const all = P.map(person) as never[]
  const people = buildSettleUpPeople({ expenses, settlements: paid as never, carryovers: [], baseCurrency: 'GBP', active: all, all })
  const listed = computeRemainingSuggestions(expenses, paid as never, people, 'GBP', true, []).map((t, i) => row('l' + i, t.from, t.to, 'suggested', t.amount, '2027-02-01T00:00:00Z'))
  return { expenses, settlements: [...paid, ...listed], frozen }
}

describe('the Leave, remove and archive sheets agree with heldPayers and positions, over random trips', () => {
  it('never says two things about one person', () => {
    const bad: string[] = []
    let heldSeen = 0
    for (let n = 0; n < 4000; n++) {
      const { expenses, settlements, frozen } = randomTrip()
      for (const me of P) {
        const { said, held, stands, rows, input } = sheet(P, expenses, settlements, frozen, me)
        const fail = (why: string) => bad.length < 5 && bad.push(`${why} | ${me} frozen=${frozen} held=${[...held]} | ${said.join(' / ')} | ${settlements.map((s) => `${s.from_user_id}>${s.to_user_id} ${s.amount} ${s.status}`)}`)
        for (const them of P.filter((p) => p !== me)) {
          const T = nameOf(them)
          const waits = said.filter((s) => s.startsWith(`${T} is listed to pay you`) || s.startsWith(`A payment to ${T} `) || s.startsWith(`${T} says a payment`))
          const owes = said.filter((s) => s.startsWith(`${T} is due to pay you`) || s.startsWith(`${T} still owes you`))
          if (waits.length && !held.has(them)) fail(`${T} is not held but is said to be waiting`)
          if (waits.length) heldSeen++
          if (owes.length && held.has(them)) fail(`${T} is held but is asked to pay`)
          if (owes.length && stands.get(them)! >= 0) fail(`${T} owes nothing but is said to`)
          if (owes.length + waits.length > 1) fail(`two lines about ${T} paying`)
        }
        if (held.has(me) && said.some((s) => s.startsWith('You still owe'))) fail('held reader is asked to pay')

        // remove: the person's own line under "Remove from trip"
        const guard = evaluateRemovalGuard({ userId: me, expenses, settlements: settlements as never, carryovers: [], activeUserIds: P, baseCurrency: 'GBP', frozen })
        const theirs = rows.flatMap((r) => (r.from === me ? [{ name: r.toName, minor: r.minor }] : r.to === me && !r.held ? [{ name: r.fromName, minor: r.minor }] : []))
        const why = removalReason({ isSoleOrganizer: false, guard, firstName: nameOf(me), currency: 'GBP', rows: theirs }) ?? ''
        if (why.includes('a payment isn’t confirmed') || why.startsWith('A payment to') || why.includes('a payment hasn')) {
          if (!held.has(me)) fail(`remove says held: ${why}`)
        } else if (why.includes('to pay') && (held.has(me) || stands.get(me)! >= 0)) fail(`remove asks: ${why}`)
        else if (why.includes('is still due') && stands.get(me)! <= 0) fail(`remove says due: ${why}`)
        for (const r of rows) if (r.to === me && held.has(r.from) && why.includes(`from ${r.fromName}`)) fail(`remove names a held payer: ${why}`)
        void input
      }
      // archive: the list of what is not settled
      const { held, stands, rows } = sheet(P, expenses, settlements, frozen, 'ann')
      const lines = archiveLines(rows)
      for (const id of P) {
        const asks = lines.filter((l) => l.startsWith(`${nameOf(id)} pays `))
        const waits = lines.filter((l) => l.startsWith(paymentWaitingFor(nameOf(id), false)) || l.startsWith(paymentWaitingFor(nameOf(id), true)))
        if (asks.length && (held.has(id) || stands.get(id)! >= 0) && bad.length < 5) bad.push(`archive asks ${id}: ${lines}`)
        if (waits.length && !held.has(id) && bad.length < 5) bad.push(`archive holds ${id}: ${lines}`)
      }
    }
    expect(bad).toEqual([])
    expect(heldSeen).toBeGreaterThan(50)
  })
})
