#!/usr/bin/env node
/**
 * Money integrity report (READ-ONLY). Builds a markdown report about expenses whose splits do not match their amount,
 * straight from the live database. No data is embedded in this file.
 *
 *   node scripts/integrity/report.mjs --project <project-ref> --out <path-outside-the-repo>.md
 *
 * It only runs `npx supabase db query --remote=<ref> --read-only`, the Supabase CLI's read-only route. Anything else
 * (writes, DDL) would be refused by the database. The report contains friends' money data, so --out is refused if it
 * is inside this repository. Names are first names only; ids are cut to 8 characters; no email addresses are read.
 *
 * Pure helpers (classify, balances) are exported for the unit test in scripts/integrity/report.test.mjs.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..')

// ---------- pure helpers ----------
const ZERO = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
const THREE = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'])
const FOUR = new Set(['CLF', 'UYW'])
export const exponent = (cur) => (ZERO.has(String(cur).toUpperCase()) ? 0 : THREE.has(String(cur).toUpperCase()) ? 3 : FOUR.has(String(cur).toUpperCase()) ? 4 : 2)
/** Integer minor units of a decimal string/number, rounded half away from zero like Postgres round(). */
export const toMinor = (amount, cur) => {
  const x = Number(amount) * 10 ** exponent(cur)
  return Math.sign(x) * Math.round(Math.abs(x) + 1e-9)
}
const baseMinor = (amount, rate, baseCur) => {
  const x = Number(amount) * Number(rate) * 10 ** exponent(baseCur)
  return Math.sign(x) * Math.round(Math.abs(x) + 1e-9)
}

/**
 * Bucket one flagged expense (plan buckets a-e).
 * a itemised receipt, money lives in claims; b rounding only; c splits changed after creation;
 * d create failed half-way (no splits and no lines); e unknown.
 */
export function classify(x) {
  const n = x.splits.length
  if (x.itemised) return { bucket: 'a', why: 'Itemised receipt with no claims yet: the money lives in claims, so splits are not expected.' }
  if (n === 0 && x.lineCount === 0) return { bucket: 'd', why: 'No splits and no line items: the expense was created but nothing says who owes it.' }
  const rawDiff = Math.abs(Number(x.amount) - x.splits.reduce((a, s) => a + Number(s.amt), 0))
  const diffMinor = Math.round(rawDiff * 10 ** exponent(x.currency) + 1e-9)
  const allEqual = x.splits.every((s) => Math.abs(Number(s.amt) - Number(x.splits[0].amt)) < 0.0001)
  const isEqualType = x.splits.every((s) => s.type === 'equal')
  const k = allEqual ? Number(x.amount) / Number(x.splits[0].amt) : NaN
  // Per-split rounding of an equal split can be off by up to half a minor unit per person.
  const roundingBound = Math.max(1, Math.ceil(n / 2))
  const createdTimes = new Set(x.splits.map((s) => s.at.slice(0, 19)))
  if (rawDiff > 0 && Math.abs(diffMinor) <= roundingBound && allEqual && isEqualType) {
    if (createdTimes.size > 1) {
      return { bucket: 'c', why: `Equal split of ${n} people, off by ${diffMinor} minor unit(s) (within per-person rounding), but the split rows were written at different times: people were added after creation.` }
    }
    const off = diffMinor === 0 ? 'less than one minor unit (a fraction of a penny/cent/yen)' : `${diffMinor} minor unit(s)`
    return { bucket: 'b', why: `Equal split of ${n} people, each share rounded to two decimals; off by ${off}, within the ${roundingBound} that rounding can explain.` }
  }
  if (allEqual && isEqualType && Number.isFinite(k) && Math.abs(k - Math.round(k)) < 0.01 && Math.round(k) > n) {
    return { bucket: 'e', why: `Every remaining row is exactly 1/${Math.round(k)} of the amount but only ${n} row(s) exist: ${Math.round(k) - n} row(s) are missing (never written or deleted). Cannot tell which from the data.` }
  }
  return { bucket: 'e', why: 'Splits do not follow a pattern the data can explain (custom amounts, or rows missing).' }
}

/** Per-person net in base minor units for ONE expense, as the app's ledger counts it. Returns null when the rate is missing. */
export function expenseDeltas(x, baseCur, splitsOverride) {
  const rate = x.currency === baseCur ? 1 : x.fxRate
  if (rate == null) return null
  const out = new Map()
  const add = (u, v) => out.set(u, (out.get(u) ?? 0) + v)
  add(x.paidBy, baseMinor(x.amount, rate, baseCur))
  if (!x.itemised) for (const s of splitsOverride ?? x.splits) add(s.u, -baseMinor(s.amt, rate, baseCur))
  return out
}

/** The "likely intended" splits: equal share of the amount among the people who have a split row. Null if none. */
export function intendedSplits(x) {
  if (x.itemised || x.splits.length === 0) return null
  const n = x.splits.length
  const total = toMinor(x.amount, x.currency)
  const base = Math.floor(total / n)
  let rem = total - base * n
  const unit = 10 ** exponent(x.currency)
  return x.splits.map((s) => {
    const share = base + (rem-- > 0 ? 1 : 0)
    return { ...s, amt: String(share / unit) }
  })
}

// ---------- database access (read-only) ----------
function arg(name) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function query(project, rawSql) {
  // The CLI reads a leading "--" as a flag, so drop comment lines first.
  const sql = rawSql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').trim()
  const r = spawnSync('npx', ['-y', 'supabase@latest', 'db', 'query', `--remote=${project}`, '--read-only', sql], { encoding: 'utf8', maxBuffer: 1 << 28 })
  const text = `${r.stdout ?? ''}`
  const start = text.indexOf('{')
  if (start < 0) throw new Error(`No JSON from the CLI: ${(r.stderr || text).slice(0, 300)}`)
  const j = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1))
  if (!j.rows) throw new Error(`Query failed: ${JSON.stringify(j).slice(0, 400)}`)
  return j.rows
}

const EXP = (col) => `(CASE WHEN upper(${col}) IN ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') THEN 0 WHEN upper(${col}) IN ('BHD','IQD','JOD','KWD','LYD','OMR','TND') THEN 3 WHEN upper(${col}) IN ('CLF','UYW') THEN 4 ELSE 2 END)`

const fmt = (minor, cur) => {
  const e = exponent(cur)
  const v = minor / 10 ** e
  return `${v < 0 ? '-' : ''}${Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: e, maximumFractionDigits: e })} ${cur}`
}

async function main() {
  const project = arg('project')
  const out = arg('out')
  if (!project || !out) {
    console.error('Usage: node scripts/integrity/report.mjs --project <ref> --out <path outside the repo>.md')
    process.exit(2)
  }
  const outPath = resolve(out)
  if (outPath === repoRoot || outPath.startsWith(repoRoot + '/')) {
    console.error('Refusing to write the report inside the repository: it contains friends\' money data.')
    process.exit(2)
  }

  const check = readFileSync(resolve(repoRoot, 'supabase/checks/money_integrity.sql'), 'utf8')
  const flagged = query(project, check)
  const ids = flagged.map((r) => `'${r.expense_id}'`).join(',')
  if (!ids) {
    writeFileSync(outPath, '# Money integrity report\n\nNo problems found.\n')
    console.log('No problems found.')
    return
  }
  const detail = query(project, `
    SELECT e.id, e.trip_id, e.paid_by, coalesce(u.first_name,'?') payer, e.description, e.amount, e.currency, e.fx_rate, e.base_currency_amount,
           e.created_at, e.updated_at, e.ai_parsed, e.status, e.claims_closed_at,
           (SELECT json_agg(json_build_object('u',s.user_id,'n',coalesce(su.first_name,'?'),'amt',s.amount,'type',s.split_type,'at',s.created_at) ORDER BY s.created_at, su.first_name)
              FROM expense_splits s LEFT JOIN users su ON su.id=s.user_id WHERE s.expense_id=e.id) splits,
           (SELECT count(*) FROM expense_line_items li WHERE li.expense_id=e.id) line_count,
           (SELECT count(*) FROM expense_item_claims c WHERE c.expense_id=e.id) claim_count,
           (SELECT count(*) FROM activity_feed a WHERE a.entity->>'id' = e.id::text OR a.metadata::text LIKE '%'||e.id::text||'%') activity_rows
    FROM expenses e LEFT JOIN users u ON u.id=e.paid_by WHERE e.id IN (${ids})`)
  const tripIds = [...new Set(detail.map((r) => `'${r.trip_id}'`))].join(',')
  const trips = query(project, `
    SELECT t.id, t.name, t.status, t.start_date, t.end_date, coalesce(t.base_currency,'GBP') base, t.settlement_snapshot IS NOT NULL frozen, t.settlement_snapshot_at,
           (SELECT count(*) FROM expenses e WHERE e.trip_id=t.id) n_expenses
    FROM trips t WHERE t.id IN (${tripIds}) ORDER BY t.created_at`)
  const auditStart = query(project, `SELECT (SELECT min(created_at) FROM activity_feed) activity_from, (SELECT min(at) FROM client_direct_writes) writes_from, (SELECT count(*) FROM client_direct_writes) writes_total`)[0]
  // Whole-trip balance as stored, mirroring public.trip_participant_balance_minor (stored fx rate; itemised = claims; settlements; carryovers).
  const balances = query(project, `
    WITH t AS (SELECT id, coalesce(base_currency,'GBP') base FROM trips WHERE id IN (${tripIds})),
    ex AS (
      SELECT e.id, e.trip_id, e.paid_by, e.amount, t.base,
             CASE WHEN e.currency = t.base THEN 1::numeric ELSE e.fx_rate END rate,
             (coalesce(e.ai_parsed,false) AND e.status IS NOT NULL AND EXISTS (SELECT 1 FROM expense_line_items li WHERE li.expense_id=e.id)) itemised
      FROM expenses e JOIN t ON t.id=e.trip_id),
    ppl AS (
      SELECT trip_id, paid_by u FROM ex UNION SELECT ex.trip_id, s.user_id FROM ex JOIN expense_splits s ON s.expense_id=ex.id
      UNION SELECT ex.trip_id, c.user_id FROM ex JOIN expense_item_claims c ON c.expense_id=ex.id
      UNION SELECT trip_id, from_user_id FROM settlements WHERE trip_id IN (SELECT id FROM t) UNION SELECT trip_id, to_user_id FROM settlements WHERE trip_id IN (SELECT id FROM t)),
    paid AS (SELECT trip_id, paid_by u, sum(round(amount*rate*power(10::numeric, ${EXP('base')}))) v FROM ex WHERE rate IS NOT NULL GROUP BY 1,2),
    owed_plain AS (SELECT ex.trip_id, s.user_id u, sum(round(s.amount*ex.rate*power(10::numeric, ${EXP('ex.base')}))) v FROM ex JOIN expense_splits s ON s.expense_id=ex.id WHERE ex.rate IS NOT NULL AND NOT ex.itemised GROUP BY 1,2),
    owed_item AS (SELECT ex.trip_id, c.user_id u, sum(round(c.amount_owed*ex.rate*power(10::numeric, ${EXP('ex.base')}))) v FROM ex JOIN expense_item_claims c ON c.expense_id=ex.id WHERE ex.rate IS NOT NULL AND ex.itemised GROUP BY 1,2),
    sp AS (SELECT st.trip_id, st.from_user_id u, sum(round(st.amount*power(10::numeric, ${EXP("coalesce(st.currency,'GBP')")}))) v FROM settlements st WHERE st.trip_id IN (SELECT id FROM t) AND coalesce(st.status,'confirmed') NOT IN ('suggested','marked_paid') GROUP BY 1,2),
    sr AS (SELECT st.trip_id, st.to_user_id u, sum(round(st.amount*power(10::numeric, ${EXP("coalesce(st.currency,'GBP')")}))) v FROM settlements st WHERE st.trip_id IN (SELECT id FROM t) AND coalesce(st.status,'confirmed') NOT IN ('suggested','marked_paid') GROUP BY 1,2)
    SELECT p.trip_id, p.u, coalesce(us.first_name,'?') name,
           coalesce(paid.v,0) - coalesce(op.v,0) - coalesce(oi.v,0) + coalesce(sp.v,0) - coalesce(sr.v,0) net_minor
    FROM ppl p LEFT JOIN users us ON us.id=p.u
      LEFT JOIN paid ON paid.trip_id=p.trip_id AND paid.u=p.u LEFT JOIN owed_plain op ON op.trip_id=p.trip_id AND op.u=p.u
      LEFT JOIN owed_item oi ON oi.trip_id=p.trip_id AND oi.u=p.u LEFT JOIN sp ON sp.trip_id=p.trip_id AND sp.u=p.u LEFT JOIN sr ON sr.trip_id=p.trip_id AND sr.u=p.u
    WHERE p.u IS NOT NULL ORDER BY p.trip_id, 3`)

  const tripById = new Map(trips.map((t) => [t.id, t]))
  const nameOf = new Map()
  for (const d of detail) {
    nameOf.set(d.paid_by, d.payer)
    for (const s of d.splits ?? []) nameOf.set(s.u, s.n)
  }
  for (const b of balances) nameOf.set(b.u, b.name)
  // Two people with the same first name in one trip get their 8-character id appended, so they stay distinguishable.
  const label = (tripId, u) => {
    const nm = nameOf.get(u) ?? '?'
    const same = new Set(balances.filter((b) => b.trip_id === tripId && b.name === nm).map((b) => b.u))
    return same.size > 1 ? `${nm} (${String(u).slice(0, 8)})` : nm
  }

  const items = detail.map((d) => {
    const check = flagged.find((f) => f.expense_id === d.id)
    const x = {
      id: d.id, tripId: d.trip_id, paidBy: d.paid_by, amount: d.amount, currency: d.currency, fxRate: d.fx_rate == null ? null : Number(d.fx_rate),
      splits: d.splits ?? [], lineCount: Number(d.line_count), claimCount: Number(d.claim_count),
      itemised: Boolean(d.ai_parsed) && d.status != null && Number(d.line_count) > 0,
    }
    return { d, x, check, cls: classify(x) }
  })

  const lines = []
  const w = (s = '') => lines.push(s)
  w('# Money integrity report (generated, read-only)')
  w()
  w('Contains friends\' money data. Do not commit, email or paste elsewhere. First names and 8-character ids only.')
  w()
  w(`Audit trail available: activity_feed from ${String(auditStart.activity_from).slice(0, 10)}, client_direct_writes from ${String(auditStart.writes_from).slice(0, 10)} (${auditStart.writes_total} rows, they record table/operation/person/time, not which expense). There is no expense_history table on live.`)
  w()
  const counts = {}
  for (const i of items) counts[i.cls.bucket] = (counts[i.cls.bucket] ?? 0) + 1
  w(`Flagged: ${items.length}. By bucket: ${Object.entries(counts).sort().map(([k, v]) => `${k}=${v}`).join(', ')}.`)
  w()

  for (const t of trips) {
    const mine = items.filter((i) => i.d.trip_id === t.id)
    w(`## Trip "${t.name}" (${t.id.slice(0, 8)})`)
    w()
    w(`Status ${t.status}; ${t.frozen ? `FROZEN since ${String(t.settlement_snapshot_at).slice(0, 10)}` : 'not frozen (open for edits)'}; ${String(t.start_date)} to ${String(t.end_date)}; base ${t.base}; ${t.n_expenses} expenses, ${mine.length} flagged.`)
    w()
    w('| Expense | Paid by | Amount | Splits sum | Diff (minor) | Diff % | Splits | Lines/claims | AI | Created | Updated | Bucket | Proposed action |')
    w('|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const { d, x, check, cls } of mine) {
      const action = cls.bucket === 'a' ? 'leave (claims pending)' : cls.bucket === 'b' || cls.bucket === 'c' ? 'leave' : cls.bucket === 'd' ? 'delete empty expense' : 'ask the payer to re-enter'
      w(`| ${d.description.slice(0, 40).replace(/\|/g, '/')} (${d.id.slice(0, 8)}) | ${label(t.id, d.paid_by)} | ${d.amount} ${d.currency} | ${check.split_sum} | ${check.difference_minor} | ${check.difference_pct}% | ${x.splits.length} | ${x.lineCount}/${x.claimCount} | ${d.ai_parsed ? 'yes' : 'no'} | ${String(d.created_at).slice(0, 10)} | ${String(d.updated_at).slice(0, 10)} | ${cls.bucket} | ${action} |`)
    }
    w()
    w('Reasoning per expense:')
    w()
    for (const { d, cls } of mine) w(`- ${d.id.slice(0, 8)}: (${cls.bucket}) ${cls.why}${Number(d.activity_rows) ? ` ${d.activity_rows} activity row(s) mention it.` : ' No activity rows mention it.'}`)
    w()
    // Effect on balances: stored vs likely intended (equal split among the people who have a row).
    const stored = new Map()
    const intended = new Map()
    const unconv = []
    for (const { x, d } of mine) {
      const a = expenseDeltas(x, t.base)
      if (!a) { unconv.push(d.id.slice(0, 8)); continue }
      const ints = intendedSplits(x)
      const b = ints ? expenseDeltas(x, t.base, ints) : a
      for (const [u, v] of a) stored.set(u, (stored.get(u) ?? 0) + v)
      for (const [u, v] of b) intended.set(u, (intended.get(u) ?? 0) + v)
    }
    const tb = balances.filter((b) => b.trip_id === t.id)
    const rows = []
    for (const b of tb) {
      const s = stored.get(b.u) ?? 0
      const i = intended.get(b.u) ?? 0
      rows.push({ u: b.u, net: Number(b.net_minor), s, i })
    }
    w(`Effect on each person's balance in ${t.base} (net, positive = is owed). "Flagged expenses as stored" and "as likely intended" cover only the flagged expenses; "trip total as stored" is the whole ledger.`)
    w()
    w('| Person | Trip total as stored | Flagged as stored | Flagged as likely intended | Shift if corrected |')
    w('|---|---|---|---|---|')
    let sumTotal = 0
    let sumFlagged = 0
    for (const r of rows) {
      sumTotal += r.net
      sumFlagged += r.s
      w(`| ${label(t.id, r.u)} | ${fmt(r.net, t.base)} | ${fmt(r.s, t.base)} | ${fmt(r.i, t.base)} | ${fmt(r.i - r.s, t.base)} |`)
    }
    w()
    w(`Flagged expenses alone leave the ledger out by ${fmt(sumFlagged, t.base)} (money credited to payers that nobody owes; negative = owed by people but credited to nobody). Whole-trip ledger sum as stored: ${fmt(sumTotal, t.base)} (also holds currency-conversion rounding from expenses that are not flagged). ${unconv.length ? `Not convertible (no stored rate, left out above): ${unconv.join(', ')}.` : ''}`)
    w('"As likely intended" = an equal share of the amount among the people who still have a split row; for receipts and empty expenses nothing can be inferred, so they are counted as stored.')
    w()
  }
  writeFileSync(outPath, lines.join('\n') + '\n')
  console.log(`Wrote ${lines.length} lines to ${outPath}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
