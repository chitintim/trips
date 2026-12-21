/**
 * Read-only before/after ledger comparison (W1-D). OLD = previous client maths (legacy/balances.ts), NEW = the ledger rule
 * (supabase/functions/_shared/money/balances.ts). Per trip and person: old net, new net, delta, plus the live SQL guard value.
 *   --self-test                 run on the built-in fixture and assert (new sums to 0, old sums to +1)
 *   --from-json FILE            compare a dump (shape: see fixtures/sample-dump.json)
 *   --fetch [--save FILE]       read the dump from live through the Supabase CLI, SELECT only, read-only transaction
 *   --out DIR                   also write report.md and report.json
 * Nothing is ever written to the database or sent anywhere.
 */
import { computeBalances as computeNew, withMoneyParticipants as idsNew } from '../../supabase/functions/_shared/money/balances.ts'
import { computeBalances as computeOld, withMoneyParticipants as idsOld } from './legacy/balances.ts'

// deno-lint-ignore no-explicit-any
type Any = any
const PROJECT = 'vrmhwfrpdaiovulornli'

export function assertSelectOnly(sql: string): void {
  const t = sql.trim().replace(/;\s*$/, '')
  if (t.includes(';') || !/^(select|with)\b/i.test(t) || /\b(insert|update|delete|drop|alter|create|grant|truncate|call|do)\b/i.test(t.replace(/'[^']*'/g, ''))) {
    throw new Error('refusing: only a single SELECT is allowed')
  }
}

async function query(sql: string): Promise<Any[]> {
  assertSelectOnly(sql)
  const out = await new Deno.Command('npx', { args: ['-y', 'supabase@latest', 'db', 'query', `--remote=${PROJECT}`, '--read-only', '-o', 'json', sql], stdout: 'piped', stderr: 'piped' }).output()
  if (!out.success) throw new Error('query failed: ' + new TextDecoder().decode(out.stderr).slice(0, 300))
  const j = JSON.parse(new TextDecoder().decode(out.stdout))
  return Array.isArray(j) ? j : (j.rows ?? [])
}

async function paged(table: string, cols = '*', order = 'id'): Promise<Any[]> {
  const rows: Any[] = []
  for (let off = 0; ; off += 500) {
    const page = await query(`select ${cols} from public.${table} order by ${order} limit 500 offset ${off}`)
    rows.push(...page)
    if (page.length < 500) return rows
  }
}

async function fetchDump(): Promise<Any> {
  const [trips, expenses, splits, lines, claims, settlements, carryovers, users, participants] = await Promise.all([
    paged('trips', 'id, name, base_currency, settlement_snapshot'),
    paged('expenses'), paged('expense_splits'), paged('expense_line_items'), paged('expense_item_claims'),
    paged('settlements'), paged('settlement_carryovers'),
    paged('users', 'id, full_name'),
    paged('trip_participants', 'trip_id, user_id, active', 'trip_id, user_id'),
  ])
  const sqlNet = await query(
    `select p.trip_id, p.user_id, b.net_minor from (select distinct trip_id, user_id from (select trip_id, user_id from public.trip_participants union select trip_id, paid_by from public.expenses) q) p, lateral public.trip_participant_balance_minor(p.trip_id, p.user_id) b`
  )
  return { trips, expenses, splits, lines, claims, settlements, carryovers, users, participants, sqlNet }
}

function assemble(d: Any, tripId: string): { expenses: Any[]; settlements: Any[]; carryovers: Any[] } {
  const num = (v: Any) => (v == null ? v : Number(v))
  const expenses = d.expenses.filter((e: Any) => e.trip_id === tripId).map((e: Any) => ({
    ...e, amount: num(e.amount), fx_rate: num(e.fx_rate),
    splits: d.splits.filter((s: Any) => s.expense_id === e.id).map((s: Any) => ({ ...s, amount: num(s.amount) })),
    line_items: d.lines.filter((l: Any) => l.expense_id === e.id).map((l: Any) => ({ ...l, quantity: num(l.quantity), total_amount: num(l.total_amount) })),
    claims: d.claims.filter((c: Any) => c.expense_id === e.id).map((c: Any) => ({ ...c, quantity_claimed: num(c.quantity_claimed), amount_owed: num(c.amount_owed), leftover_amount: num(c.leftover_amount), leftover_quantity: num(c.leftover_quantity) })),
    allocation_link: null,
  }))
  const settlements = d.settlements.filter((s: Any) => s.trip_id === tripId).map((s: Any) => ({ ...s, amount: num(s.amount), status: s.status ?? 'confirmed' }))
  const carryovers = d.carryovers.filter((c: Any) => c.trip_id === tripId).map((c: Any) => ({ ...c, amount: num(c.amount) }))
  return { expenses, settlements, carryovers }
}

export function compare(d: Any) {
  const names = new Map<string, string>((d.users ?? []).map((u: Any) => [u.id, u.full_name ?? u.id]))
  const sql = new Map<string, number>((d.sqlNet ?? []).map((r: Any) => [`${r.trip_id}:${r.user_id}`, Number(r.net_minor)]))
  const trips = d.trips.map((t: Any) => {
    const { expenses, settlements, carryovers } = assemble(d, t.id)
    const roster = (d.participants ?? []).filter((p: Any) => p.trip_id === t.id).map((p: Any) => p.user_id)
    const base = t.base_currency
    const oldRes = computeOld(expenses, settlements, idsOld(roster, expenses, settlements, base, carryovers), base, carryovers)
    const newRes = computeNew(expenses, settlements, idsNew(roster, expenses, settlements, base, carryovers), base, carryovers)
    const oldBy = new Map<string, number>(oldRes.balances.map((b: Any) => [b.userId, b.netBalanceMinor]))
    const newBy = new Map<string, number>(newRes.balances.map((b: Any) => [b.userId, b.netBalanceMinor]))
    const snap = new Map<string, number>(((t.settlement_snapshot?.balances ?? []) as Any[]).map((b) => [b.userId, Math.round(Number(b.netBalance) * 10 ** (base === 'JPY' ? 0 : base === 'KWD' ? 3 : 2))]))
    const people = [...new Set([...oldBy.keys(), ...newBy.keys()])].map((u) => {
      const o = oldBy.get(u) ?? 0, n = newBy.get(u) ?? 0
      return { userId: u, name: names.get(u) ?? u, oldNet: o, newNet: n, delta: n - o, sqlNet: sql.get(`${t.id}:${u}`) ?? null, snapshotNet: snap.get(u) ?? null }
    })
    return {
      tripId: t.id, name: t.name, base, frozen: !!t.settlement_snapshot, missingRate: newRes.expensesMissingRate,
      oldSum: people.reduce((a, p) => a + p.oldNet, 0), newSum: people.reduce((a, p) => a + p.newNet, 0),
      changed: people.some((p) => p.delta !== 0), people,
    }
  })
  const all = trips.flatMap((t: Any) => t.people)
  return { trips, summary: { trips: trips.length, tripsChanged: trips.filter((t: Any) => t.changed).length, people: all.length, peopleChanged: all.filter((p: Any) => p.delta !== 0).length, largestAbsDelta: Math.max(0, ...all.map((p: Any) => Math.abs(p.delta))), newSumsAllZero: trips.every((t: Any) => t.newSum === 0) } }
}

export function toMarkdown(r: ReturnType<typeof compare>): string {
  const out = ['# Ledger comparison (minor units of each trip base currency)', '', `Trips ${r.summary.trips}, changed ${r.summary.tripsChanged}; people ${r.summary.people}, changed ${r.summary.peopleChanged}; largest change ${r.summary.largestAbsDelta}; every new sum zero: ${r.summary.newSumsAllZero}`, '']
  for (const t of r.trips) {
    out.push(`## ${t.name} (${t.base})${t.frozen ? ' FROZEN: stored snapshot unchanged, live figures are display only' : ''}`, `old sum ${t.oldSum}, new sum ${t.newSum}${t.missingRate.length ? `, no-rate expenses: ${t.missingRate.length}` : ''}`, '', '| person | old | new | change | old SQL guard | stored snapshot |', '|---|---:|---:|---:|---:|---:|')
    for (const p of t.people) out.push(`| ${p.name} | ${p.oldNet} | ${p.newNet} | ${p.delta === 0 ? '' : p.delta} | ${p.sqlNet ?? ''} | ${p.snapshotNet ?? ''} |`)
    out.push('')
  }
  return out.join('\n')
}

async function main() {
  const a = Deno.args
  const arg = (k: string) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined)
  let dump: Any
  if (a.includes('--self-test')) {
    dump = JSON.parse(await Deno.readTextFile(new URL('./fixtures/sample-dump.json', import.meta.url)))
    const r = compare(dump)
    const t = r.trips[0]
    if (t.newSum !== 0 || t.oldSum !== 1) throw new Error(`self-test failed: old ${t.oldSum}, new ${t.newSum}`)
    for (const bad of ['delete from x', 'select 1; drop table y', 'update t set a=1']) { try { assertSelectOnly(bad); throw new Error('guard missed ' + bad) } catch (e) { if (!String(e).includes('refusing')) throw e } }
    assertSelectOnly('select 1')
    console.log(toMarkdown(r)); console.log('SELF-TEST PASS: old sum +1, new sum 0, non-SELECT refused'); return
  }
  if (a.includes('--from-json')) dump = JSON.parse(await Deno.readTextFile(arg('--from-json')!))
  else if (a.includes('--fetch')) { dump = await fetchDump(); if (arg('--save')) await Deno.writeTextFile(arg('--save')!, JSON.stringify(dump)) }
  else { console.error('usage: --self-test | --from-json FILE | --fetch [--save FILE] [--out DIR]'); Deno.exit(2) }
  const r = compare(dump)
  const md = toMarkdown(r)
  console.log(md)
  const dir = arg('--out')
  if (dir) { await Deno.mkdir(dir, { recursive: true }); await Deno.writeTextFile(`${dir}/report.md`, md); await Deno.writeTextFile(`${dir}/report.json`, JSON.stringify(r, null, 1)) }
}
if (import.meta.main) await main()
