// Run by db/run.mjs after the parts of supabase/tests/pglite/parts, in the same module: `db`, `ok`, `eq`, `call`, `U` and the rest come from them.
// ======================================================================================================================================
// THE EXPENSE EDITOR AGAINST THE REAL DATABASE FUNCTIONS. The editor's own modules (state, payload builders, "who is affected") are loaded and driven
// on receipts held here, and what they say is compared with what the functions then do:
//   * what the editor says will change for other people IS what changes, person by person, for reitemize_expense (hand-made cases and random ones);
//   * somebody who has left the trip keeps their charge through every save that does not name them.
// ======================================================================================================================================
{
  const { createServer } = await import('vite')
  const vite = await createServer({ root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom' })
  const load = p => vite.ssrLoadModule('/src/features/expenses/' + p)
  const S = await load('editor/editorState.ts')
  const P = await load('editor/people.ts')
  const PAY = await load('editor/expenseSavePayload.ts')
  const RUN = await load('editor/reitemizeRun.ts')
  const W = await load('editor/wizardState.ts')
  const I = await load('itemized/itemizedState.ts')
  const E = await load('itemized/receiptEffects.ts')
  const C = await load('editor/saveCheck.ts')
  const R = await load('editor/rebase.ts')
  const RP = await load('editor/replay.ts')
  const WR = await load('editor/editorWrites.ts')

  const q = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const TRIP = '10000000-0000-0000-0000-0000000ed170'
  const ME = 9901, BO = 9902, CY = 9903, DEE = 9904
  const EVERY = [ME, BO, CY, DEE]
  const NAME = { [U(ME)]: 'Alex', [U(BO)]: 'Bo', [U(CY)]: 'Cy', [U(DEE)]: 'Dee' }
  for (const n of EVERY) await q(`insert into auth.users(id) values ($1) on conflict do nothing`, [U(n)])
  for (const n of EVERY) await q(`insert into users(id, full_name) values ($1,$2) on conflict (id) do nothing`, [U(n), NAME[U(n)]])
  await q(`insert into trips(id, name, location, base_currency, created_by, start_date, end_date) values ($1,'editor','x','GBP',$2,'2027-02-01','2027-02-10') on conflict (id) do nothing`, [TRIP, U(ME)])
  for (const n of EVERY) await q(`insert into trip_participants(trip_id, user_id, role, active) values ($1,$2,$3,true) on conflict do nothing`, [TRIP, U(n), n === ME ? 'organizer' : 'participant'])
  const setActive = async (n, active) => { await q(`alter table trip_participants disable trigger user`); await q(`update trip_participants set active=$3 where trip_id=$1 and user_id=$2`, [TRIP, U(n), active]); await q(`alter table trip_participants enable trigger user`) }

  /** The expense as the app reads it. */
  const readExpense = async id => {
    const [e] = await q(`select id::text, trip_id::text, paid_by::text, amount::float, currency, description, category::text, vendor_name, payment_date::text, receipt_url, participant_ids::text[] participant_ids, fx_rate::float, fx_rate_date::text, rate_source, base_currency_amount::float, updated_at::text from expenses where id=$1`, [id])
    const line_items = await q(`select id::text, line_number, name_original, name_english, quantity::float, unit_price::float, subtotal::float, tax_amount::float, service_amount::float, line_discount_amount::float, total_amount::float, shared_by_all from expense_line_items where expense_id=$1 order by line_number`, [id])
    const claims = await q(`select line_item_id::text, user_id::text, quantity_claimed::float, amount_owed::float, leftover_quantity::float, leftover_amount::float from expense_item_claims where expense_id=$1`, [id])
    const splits = await q(`select user_id::text, amount::float, split_type::text, percentage::float, shares::float from expense_splits where expense_id=$1 order by user_id`, [id])
    return { ...e, payment_date: e.payment_date ?? '2027-02-01', category: e.category ?? 'food', line_items, claims, splits }
  }
  const owed = async id => Object.fromEntries((await q(`select user_id::text u, round(sum(amount_owed) * 100)::int a from expense_item_claims where expense_id=$1 group by user_id`, [id])).map(r => [r.u, r.a]))

  const activeIds = async () => (await q(`select user_id::text u from trip_participants where trip_id=$1 and coalesce(active,true)`, [TRIP])).map(r => r.u)
  const tripPeople = async () => (await q(`select user_id::text, active, confirmation_status::text from trip_participants where trip_id=$1`, [TRIP]))
  const BLANK = active => ({ ...W.emptyWizardDraft({ today: '2027-02-01', baseCurrency: 'GBP', currentUserId: U(ME), allParticipantIds: active }), clientId: 'x' })

  /** The editor as it opens on a saved expense, with the same calls the component makes. */
  const openEditor = async id => {
    const editing = await readExpense(id)
    const active = await activeIds()
    const draft = S.openingDraft({ editing, blank: BLANK(active), defaultTagged: active, parsed: null, receipt: null, receiptPath: null, active })
    const session = S.openingSession({ editing, initial: draft, restored: false, parsed: null, receipt: null, receiptPath: null })
    return { editing, active, state: { draft, session } }
  }
  const run = (ed, event) => ({ ...ed, state: S.step(ed.state, event) })
  const tick = (ed, fn) => run(ed, { type: 'atMeal', ids: fn(S.peopleAtMeal(ed.state.draft)) })
  const editItems = (ed, fn) => run(ed, { type: 'items', items: fn(S.shownItems(ed.state.draft)) })
  const price = (ed, i, text) => editItems(ed, items => I.setLineAmount(items, items.lineItems[i].lineNumber, 'lineTotal', text))

  /** "Save, then who had what": the header and lines the component sends. */
  const itemsSave = async ed => {
    const { editing, active, state: { draft } } = ed
    const items = S.shownItems(draft)
    const { lines, totalMinor } = I.buildSaveLines(items)
    const allowed = P.allowedPeople(editing, active)
    const wasItemised = editing.line_items.length > 0
    const people = P.itemisedPeople({
      ticked: P.onTrip(S.peopleAtMeal(draft), allowed), allowed,
      saved: wasItemised ? { seeded: P.savedPeople(editing, active, active), stored: editing.participant_ids } : null,
      defaults: P.savedPeople({ ...editing, participant_ids: null }, active, active),
    })
    const payload = PAY.buildItemizedExpensePayload(draft, { currency: items.currency, totalMajor: totalMinor / (items.currency === 'JPY' ? 1 : 100), lineItems: lines }, null, people, editing.receipt_url)
    return { payload, lines, people }
  }
  const predict = async (ed, save) => E.receiptEffects({
    lines: ed.editing.line_items, claims: ed.editing.claims, currency: ed.editing.currency, paidBy: ed.editing.paid_by, people: ed.editing.participant_ids,
    trip: await tripPeople(), confirmationEnabled: false,
    notThere: (await q(`select user_id::text u from expense_claim_responses where expense_id=$1 and response='not_there'`, [ed.editing.id])).map(r => r.u),
    next: { currency: save.payload.currency, paidBy: save.payload.paid_by, people: save.payload.participant_ids === undefined ? 'keep' : save.payload.participant_ids, lines: save.lines },
  })
  const reitemise = (ed, save, preview) => call(ME, `select reitemize_expense($1,$2::jsonb,$3::jsonb,$4) j`, [ed.editing.id, JSON.stringify(RUN.toRpcHeader(save.payload)), JSON.stringify(RUN.toRpcLines(save.lines)), preview])
  /** As the editor writes it: with the version of the copy it was worked out from. */
  const reitemiseAt = (ed, save, version) => call(ME, `select reitemize_expense($1,$2::jsonb,$3::jsonb,false,$4::timestamptz) j`, [ed.editing.id, JSON.stringify(RUN.toRpcHeader(save.payload)), JSON.stringify(RUN.toRpcLines(save.lines)), version])

  /** Save for real and check the prediction against what happened to everybody but the person saving. Returns what changed. */
  const saveAndCompare = async (label, ed) => {
    const save = await itemsSave(ed)
    const said = (await predict(ed, save)).filter(c => c.userId !== U(ME))
    const was = await owed(ed.editing.id)
    const out = await reitemise(ed, save, false)
    if (out.e) { ok(`editor: ${label}: the save is accepted`, false, out.e.message); return null }
    const now = await owed(ed.editing.id)
    const changed = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(u => u !== U(ME) && (was[u] ?? 0) !== (now[u] ?? 0)).sort()
    eq(`editor: ${label}: the people named are the people whose money moves`, said.filter(c => c.before !== c.after).map(c => c.userId).sort(), changed)
    eq(`editor: ${label}: and by the amounts said`, said.filter(c => c.before !== c.after).map(c => [c.userId, c.after]).sort(), changed.map(u => [u, now[u] ?? 0]).sort())
    eq(`editor: ${label}: claims said to be cleared are the ones the database clears`, said.filter(c => c.cleared).map(c => c.userId).sort(), out.r.j.cleared_user_ids.filter(u => u !== U(ME)).sort())
    return { changed, was, now, save }
  }

  /** A receipt of 60 shared equally as one table item by Alex, Bo and Cy (20 each), with a wine line Bo claimed. */
  const receipt = async ({ people = [ME, BO, CY], wine = 30, table = 60, leftovers = false, claimers = [BO] } = {}) => {
    const E1 = await mkExpense({ trip: TRIP, payer: ME, amount: table + wine, currency: 'GBP', desc: 'editor', tagged: people, lines: [['table', 1, table], ['wine', 1, wine]] })
    await q(`update expense_line_items set shared_by_all = true where id = $1`, [E1.lines[0]])
    await q(`select public._receipt_resplit_table_items($1)`, [E1.id])
    if (claimers.length) { const r = await SET(ME, E1.id, [{ line_item_id: E1.lines[1], user_ids: claimers.map(U) }]); if (r.e) throw r.e }
    if (leftovers) { const r = await SHARE(ME, E1.id, 'everyone'); if (r.e) throw r.e }
    return E1
  }

  // ---- somebody who has left keeps their charge -----------------------------------------------------------------------------------------------
  const left = async (label, opts, edit, expectCy) => {
    await setActive(CY, true)
    const x = await receipt(opts)
    await setActive(CY, false)
    const before = (await owed(x.id))[U(CY)] ?? 0
    let ed = await openEditor(x.id)
    ed = edit(ed)
    const out = await saveAndCompare(label, ed)
    if (out) eq(`editor: ${label}: Cy, who has left, still owes what they did`, (await owed(x.id))[U(CY)] ?? 0, expectCy ?? before)
    return out
  }
  await left('open and save, a list naming somebody who left', {}, ed => ed)
  await left('the price of another line', {}, ed => price(ed, 1, '33.00'))
  await left('no stored list, they hold claims', { people: null, claimers: [BO, CY] }, ed => ed)
  await left('no stored list, their table share only', { people: null, claimers: [BO] }, ed => price(ed, 1, '33.00'))
  await left('a receipt that lists only them', { people: [CY], claimers: [] }, ed => ed)
  await left('unticking somebody else', { claimers: [] }, ed => tick(ed, ids => ids.filter(u => u !== U(BO))), 3000)
  await left('unticking them by name', {}, ed => tick(ed, ids => ids.filter(u => u !== U(CY))), 0)

  // ---- shared leftovers ------------------------------------------------------------------------------------------------------------------------
  {
    await setActive(CY, true)
    const x = await receipt({ table: 30, wine: 60, claimers: [], leftovers: true })
    let ed = await openEditor(x.id)
    ed = editItems(ed, items => ({ ...items, adjustments: { ...items.adjustments, tipMinor: 900 } }))
    const save = await itemsSave(ed)
    const said = await predict(ed, save)
    const pv = await reitemise(ed, save, true)
    eq('editor: leftovers: the database says only that they are reset', [pv.r.j.leftovers_cleared, pv.r.j.cleared_user_ids], [true, []])
    ok('editor: leftovers: the editor names who and how much', said.filter(c => c.userId !== U(ME)).every(c => c.leftovers && c.before !== c.after) && said.length >= 2, said)
    await saveAndCompare('a tip on shared leftovers', ed)
  }

  // ---- plain splits with somebody who has left -------------------------------------------------------------------------------------------------
  {
    const plain = async () => {
      await setActive(CY, true)
      const r = await call(ME, `select save_expense($1::jsonb,$2::jsonb,$3,null) j`, [JSON.stringify({ trip_id: TRIP, paid_by: U(ME), amount: 60, currency: 'GBP', description: 'taxi', category: 'transport', payment_date: '2027-02-01', participant_ids: [ME, BO, CY].map(U) }),
        JSON.stringify([ME, BO, CY].map(n => ({ user_id: U(n), amount: 20, split_type: 'equal' }))), '22222222-0000-0000-0000-' + String(Math.floor(Math.random() * 1e12)).padStart(12, '0')])
      if (r.e) throw r.e
      await setActive(CY, false)
      return r.r.j.id
    }
    const splitsOf = async id => Object.fromEntries((await q(`select user_id::text u, amount::float a from expense_splits where expense_id=$1`, [id])).map(r => [r.u, r.a]))
    const plainSave = async (label, patch, expected) => {
      const id = await plain()
      let ed = await openEditor(id)
      if (patch) ed = run(ed, { type: 'edit', patch })
      const seen = P.asSeen(ed.state.draft, P.allowedPeople(ed.editing, ed.active))
      const amount = Number(seen.amount)
      const fx = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }
      const splits = PAY.buildSplitRows(seen, amount, fx)
      const payload = PAY.buildExpensePayload(seen, amount, null, null, { includeParticipantIds: false })
      const out = await call(ME, `select save_expense($1::jsonb,$2::jsonb,$3,$4) j`, [JSON.stringify(payload), JSON.stringify(splits), id, ed.editing.updated_at])
      if (out.e) return ok(`editor: ${label}: accepted`, false, out.e.message)
      const now = await splitsOf(id)
      eq(`editor: ${label}: shares`, [now[U(ME)], now[U(BO)], now[U(CY)]], expected)
    }
    await plainSave('plain split, open and save', null, [20, 20, 20])
    await plainSave('plain split, a new title', { description: 'cab' }, [20, 20, 20])
    await plainSave('plain split, a new price', { amount: '66' }, [22, 22, 22])

    // Plain to items: the list sent keeps them.
    const id = await plain()
    let ed = await openEditor(id)
    ed = run(ed, { type: 'openItems' })
    ed = editItems(ed, items => I.setLineAmount({ ...items, lineItems: [{ ...items.lineItems[0], nameOriginal: 'fare' }] }, items.lineItems[0].lineNumber, 'lineTotal', '60'))
    const save = await itemsSave(ed)
    const out = await reitemise(ed, save, false)
    ok('editor: plain split to items with somebody who left: accepted', !out.e, out.e?.message)
    eq('editor: and they are on the receipt', (await q(`select participant_ids::text[] p from expenses where id=$1`, [id]))[0].p.sort(), [ME, BO, CY].map(U).sort())

    // Items to a split: the database refuses a NEW split for somebody who has left, and the editor says so before trying.
    await setActive(CY, true)
    const x = await receipt({ claimers: [], table: 0.01, wine: 59.99 })
    await q(`delete from expense_item_claims where expense_id=$1`, [x.id])
    await setActive(CY, false)
    const conv = await openEditor(x.id)
    const rows = [ME, BO, CY].map(n => ({ user_id: U(n), amount: 20, split_type: 'equal' }))
    const refused = await call(ME, `select convert_to_plain_expense($1,$2::jsonb,$3::jsonb,$4) j`, [x.id, JSON.stringify({ description: 'x' }), JSON.stringify(rows), conv.editing.updated_at])
    eq('editor: items to a split with somebody who left: the database refuses', refused.e?.hint, 'not_member')
    ok('editor: and the editor says why first', /Cy has left the trip and can't be put in a new split/.test(P.refusedPeople({ shares: rows.map(r => r.user_id), hadShares: [], active: conv.active, former: [], nameOf: u => NAME[u] }) ?? ''))
  }

  // ---- random receipts, random edits, and other people acting while the form is open ----------------------------------------------------------
  {
    let seed = 20261223
    const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const n = k => Math.floor(rand() * k)
    const FORMER = 9905
    NAME[U(FORMER)] = 'Eve'
    await q(`insert into auth.users(id) values ($1) on conflict do nothing`, [U(FORMER)])
    await q(`insert into users(id, full_name) values ($1,'Eve') on conflict (id) do nothing`, [U(FORMER)])
    /** The snapshot the app reads (freshReceipt.ts), from this database. */
    const snapshot = async id => {
      const expense = await readExpense(id)
      const people = await q(`select p.user_id::text, p.active, p.confirmation_status::text, (u.deleted_at is not null) deleted from trip_participants p join users u on u.id = p.user_id where p.trip_id=$1`, [TRIP])
      const answers = await q(`select user_id::text u, response r from expense_claim_responses where expense_id=$1`, [id])
      return { expense, people, done: answers.filter(a => a.r === 'done').map(a => a.u), notThere: answers.filter(a => a.r === 'not_there').map(a => a.u) }
    }
    /** `owed` counts hundredths; a yen has none. */
    const owedIn = async (id, yen) => Object.fromEntries(Object.entries(await owed(id)).map(([u, v]) => [u, yen ? v / 100 : v]))
    const tally = { saves: 0, moved: 0, acted: 0, blocked: 0, confirmation: 0, deleted: 0, former: 0, partial: 0, discount: 0, yen: 0 }
    for (let trial = 0; trial < 260; trial++) {
      await setActive(CY, true)
      await q(`insert into trip_participants(trip_id, user_id, role, active) values ($1,$2,'participant',true) on conflict (trip_id, user_id) do update set active = true`, [TRIP, U(FORMER)])
      await q(`update users set deleted_at = null where id = $1`, [U(DEE)])
      const confirmation = rand() < 0.3
      await q(`update trips set confirmation_enabled = $2 where id = $1`, [TRIP, confirmation])
      for (const p of EVERY) await q(`update trip_participants set confirmation_status = $3 where trip_id=$1 and user_id=$2`, [TRIP, U(p), confirmation ? ['confirmed', 'confirmed', 'pending', 'declined'][p === ME ? 0 : n(4)] : null]).catch(() => {})
      const yen = rand() < 0.2
      const amountOf = () => (yen ? 100 + n(4000) : (100 + n(4000)) / 100)
      // A yen line's amount divides by its quantity, so no unit price has a fraction of a yen.
      const lines = Array.from({ length: 1 + n(3) }, (_, i) => { const qty = 1 + n(3); return ['d' + i, qty, yen ? qty * (50 + n(1300)) : amountOf()] })
      const people = rand() < 0.35 ? null : [...EVERY, FORMER].filter(() => rand() < 0.7)
      const x = await mkExpense({ trip: TRIP, payer: ME, amount: lines.reduce((a, l) => a + l[2], 0), currency: yen ? 'JPY' : 'GBP', desc: 'random', tagged: people && people.length ? people : null, lines })
      if (yen) { await q(`update expenses set fx_rate = 0.005, rate_source = 'auto' where id = $1`, [x.id]); tally.yen++ }
      if (rand() < 0.25) { await q(`update expense_line_items set line_discount_amount = 1, total_amount = subtotal - 1 where expense_id = $1 and subtotal > 2`, [x.id]); await q(`update expenses set amount = (select sum(total_amount) from expense_line_items where expense_id = $1) where id = $1`, [x.id]); tally.discount++ }
      for (const id of x.lines) if (rand() < 0.4) await q(`update expense_line_items set shared_by_all = true where id = $1`, [id])
      await q(`select public._receipt_resplit_table_items($1)`, [x.id])
      for (const id of x.lines) if (rand() < 0.6) await SET(ME, x.id, [{ line_item_id: id, user_ids: EVERY.filter(() => rand() < 0.4).map(U) }])
      // Part of an item only.
      if (rand() < 0.3) {
        const r = await call(null, `insert into expense_item_claims(line_item_id, user_id, expense_id, quantity_claimed, amount_owed) select id, $2, expense_id, round(quantity / 4, 2), round(total_amount / 4, case when $3 then 0 else 2 end) from expense_line_items where id = $1 and not shared_by_all and not exists (select 1 from expense_item_claims c where c.line_item_id = $1) returning 1`, [x.lines[0], U([BO, CY, DEE][n(3)]), yen])
        if (r.r) tally.partial++
      }
      if (rand() < 0.3) await SHARE(ME, x.id, rand() < 0.5 ? 'everyone' : 'claimed')
      if (rand() < 0.25) await q(`insert into expense_claim_responses(expense_id, user_id, response) values ($1,$2,'not_there') on conflict do nothing`, [x.id, U([BO, CY, DEE][n(3)])]).catch(() => {}) // refused for somebody with items of their own
      if (rand() < 0.2) { await q(`update users set deleted_at = now() where id = $1`, [U(DEE)]); tally.deleted++ }
      if (rand() < 0.4) await setActive(CY, false)
      if (people?.includes(FORMER) && rand() < 0.3) { await q(`delete from trip_participants where trip_id=$1 and user_id=$2`, [TRIP, U(FORMER)]).catch(() => {}); tally.former++ } else await setActive(FORMER, false)

      // ---- the form opens
      let ed = await openEditor(x.id)
      const opened = await snapshot(x.id)
      // ---- somebody else acts
      let other = null
      if (rand() < 0.5) {
        const who = [BO, CY, DEE][n(3)]
        const what = n(6)
        if (what === 0) { const r = await SET(ME, x.id, [{ line_item_id: x.lines[n(x.lines.length)], user_ids: [U(who)] }]); other = r.e ? null : 'claims' }
        else if (what === 1) { await q(`delete from expense_item_claims where expense_id=$1 and user_id=$2`, [x.id, U(who)]); other = 'unclaims' }
        else if (what === 2) { const r = await SHARE(ME, x.id, 'everyone'); other = r.e ? null : 'shares leftovers' }
        else if (what === 3) { await respond(x.id, who, 'done').catch(() => {}); other = 'says that is everything' }
        else if (what === 4) { await q(`update expenses set description = 'renamed by someone' where id=$1`, [x.id]); other = 'edits' }
        else { await setActive(who, false); other = 'leaves' }
        if (other) tally.acted++
      }
      // ---- the edits, on the form as it was opened
      for (let k = n(4); k > 0; k--) {
        const items = S.shownItems(ed.state.draft)
        const pick = n(7)
        if (pick === 0) ed = price(ed, n(items.lineItems.length), String(yen ? 60 * (1 + n(60)) : amountOf()))
        else if (pick === 1) ed = editItems(ed, it => ({ ...it, adjustments: { ...it.adjustments, tipMinor: n(500), discountMinor: rand() < 0.3 ? n(50) : it.adjustments.discountMinor } }))
        else if (pick === 2 && items.lineItems.length > 1) ed = editItems(ed, it => I.removeLineItem(it, it.lineItems[n(it.lineItems.length)].lineNumber))
        else if (pick === 3) ed = editItems(ed, it => { const next = I.addLineItem(it); const l = next.lineItems.at(-1); return I.setLineAmount({ ...next, lineItems: next.lineItems.map(v => (v === l ? { ...v, nameOriginal: 'new' } : v)) }, l.lineNumber, 'lineTotal', yen ? '7' : '7.00') })
        else if (pick === 4) ed = run(ed, { type: 'edit', patch: { paidBy: U([ME, BO][n(2)]) } })
        else {
          const allowed = P.allowedPeople(ed.editing, ed.active)
          const who = allowed[n(allowed.length)]
          ed = tick(ed, ids => (ids.includes(who) ? ids.filter(u => u !== who) : [...ids, who]))
        }
      }
      const items = S.shownItems(ed.state.draft)
      const allowed = P.allowedPeople(ed.editing, ed.active)
      if (P.nobodyChosen(S.peopleAtMeal(ed.state.draft), allowed) || I.draftTotalMinor(items) <= 0 || I.validateDraftLines(items).length || I.computeDraftLines(items).some(l => l.totalMinor < 0)) continue
      // ---- Save: what the component does
      const save = await itemsSave(ed)
      if (yen) { save.payload.fx_rate = undefined }
      const now = await snapshot(x.id)
      const check = C.checkReceiptSave({ opened, now, write: { header: save.payload, lines: save.lines }, me: U(ME), baseCurrency: 'GBP', confirmationEnabled: confirmation, nameOf: u => NAME[u] ?? u })
      if (check.blocked) {
        tally.blocked++
        ok(`editor: random ${trial}: blocked only when somebody else edited it or left`, other === 'edits' || other === 'leaves', [other, check.blocked])
        continue
      }
      if (other === 'edits') ok(`editor: random ${trial}: another person's edit is never saved over`, false, check)
      // Whatever somebody else did that the form did not see is said.
      if (other && JSON.stringify([opened.expense.claims, opened.done, opened.people.map(p => [p.user_id, p.active]).sort()]) !== JSON.stringify([now.expense.claims, now.done, now.people.map(p => [p.user_id, p.active]).sort()])) {
        const mine = c => c.filter(v => v.user_id !== U(ME))
        if (JSON.stringify(mine(opened.expense.claims)) !== JSON.stringify(mine(now.expense.claims))) ok(`editor: random ${trial}: ${other}: said before anything is written`, check.notices.length > 0, [other, opened.expense.claims, now.expense.claims])
      }
      const was = await owedIn(x.id, yen)
      const out = await reitemise(ed, save, false)
      if (out.e) {
        // The one refusal the editor cannot foresee from here: nothing is written, and it says why elsewhere (refusedPeople).
        ok(`editor: random ${trial}: refused only for somebody with no record or a deleted account`, /must be on this trip|deleted/i.test(out.e.message), out.e.message)
        continue
      }
      tally.saves++
      if (confirmation) tally.confirmation++
      const after = await owedIn(x.id, yen)
      const changed = [...new Set([...Object.keys(was), ...Object.keys(after)])].filter(u => u !== U(ME) && (was[u] ?? 0) !== (after[u] ?? 0)).sort()
      if (changed.length) tally.moved++
      eq(`editor: random ${trial}: what was said is what everybody else owes (${other ?? 'nobody else acted'})`,
        Object.entries(check.expected).filter(([, v]) => v).sort(), Object.entries(after).filter(([u, v]) => u !== U(ME) && v).sort())
      eq(`editor: random ${trial}: nobody's money moves without being named`, changed.filter(u => !check.changes.some(c => c.userId === u)), [])
      eq(`editor: random ${trial}: claims said to be cleared are the ones cleared`, check.changes.filter(c => c.cleared).map(c => c.userId).sort(), out.r.j.cleared_user_ids.filter(u => u !== U(ME)).sort())
    }
    ok(`editor: random: every case was met ${JSON.stringify(tally)}`, tally.saves > 150 && tally.moved > 60 && tally.acted > 80 && tally.blocked > 10 && ['confirmation', 'deleted', 'former', 'partial', 'discount', 'yen'].every(k => tally[k] > 5), tally)
    await q(`update trips set confirmation_enabled = false where id = $1`, [TRIP])
    await q(`update users set deleted_at = null where id = $1`, [U(DEE)])
  }

  // ---- somebody else saves while the form is open: a save writes only what this person changed, on every route -----------------------------------
  {
    for (const u of EVERY) await setActive(u, true)
    let seed = 20261224
    const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const n = k => Math.floor(rand() * k)
    const draftOf = async expense => { const active = await activeIds(); return S.openingDraft({ editing: expense, blank: BLANK(active), defaultTagged: active, parsed: null, receipt: null, receiptPath: null, active }) }
    const save = (payload, splits, id, stamp) => call(ME, `select save_expense($1::jsonb,$2::jsonb,$3,$4::timestamptz)`, [JSON.stringify(payload), splits ? JSON.stringify(splits) : null, id, stamp])
    const nameOf = u => NAME[u] ?? u

    // ---- the header and plain-split routes
    const newPlain = async () => {
      const id = (await q(`select gen_random_uuid()::text i`))[0].i
      const r = await save({ trip_id: TRIP, paid_by: U(ME), amount: 60, currency: 'GBP', description: 'Taxi', category: 'transport', payment_date: '2027-02-02' }, [ME, BO, CY].map(u => ({ user_id: U(u), amount: 20, split_type: 'equal' })), id, null)
      if (r.e) throw r.e
      return id
    }
    const shares = a => [ME, BO, CY].map((u, i) => ({ user_id: U(u), amount: a[i], split_type: 'custom' }))
    const PLAIN = {
      nothing: d => d,
      title: (d, who) => ({ ...d, description: who + ' title' }),
      payer: (d, who) => ({ ...d, paidBy: U(who === 'their' ? BO : CY) }),
      date: (d, who) => ({ ...d, paymentDate: who === 'their' ? '2027-02-03' : '2027-02-04' }),
      category: (d, who) => ({ ...d, category: who === 'their' ? 'food' : 'other' }),
      split: (d, who) => { const a = Number(d.amount); const x = who === 'their' ? 10 : 5; return { ...d, splitMode: 'custom', splitEntries: [ME, BO, CY].map((u, i) => ({ userId: U(u), value: String(i === 0 ? a / 3 + x : i === 1 ? a / 3 - x : a / 3) })) } },
      amount: (d, who) => { const a = who === 'their' ? 90 : 66; return { ...d, amount: String(a), money: undefined, splitMode: 'equal', splitEntries: [] } },
    }
    const facts = e => ({ description: e.description, paid_by: e.paid_by, payment_date: e.payment_date, category: e.category, money: JSON.stringify([e.amount, e.splits.map(x => [x.user_id, x.amount])]) })
    /** Write `draft` over what is stored (`was`), as the component does: only what differs. */
    const writePlain = async (draft, was) => {
      const sharing = R.moneyKey(draft) !== R.moneyKey(await draftOf(was))
      const full = PAY.buildExpensePayload(draft, Number(draft.amount), was.receipt_url, null, { includeParticipantIds: false })
      const changed = R.changedOnly(full, was)
      return save(Object.keys(changed).length ? changed : { description: was.description }, sharing ? PAY.buildSplitRows(draft, Number(draft.amount), { fx_rate: null }, 'GBP') : null, was.id, was.updated_at)
    }
    const tally = { plain: 0, items: 0, conflicts: 0, twice: 0 }
    const kinds = Object.keys(PLAIN)
    for (let trial = 0; trial < 160; trial++) {
      const id = await newPlain()
      let baseRow = await readExpense(id)
      let base = await draftOf(baseRow)
      const myKind = kinds[n(kinds.length)]
      let mine = PLAIN[myKind](base, 'my')
      const pickSide = rand() < 0.5 ? 'mine' : 'theirs'
      const acted = []
      const rounds = 1 + (rand() < 0.3 ? 1 : 0)
      let expected = null
      for (let round = 0; round < rounds; round++) {
        const theirKind = kinds[n(kinds.length)]
        acted.push(theirKind)
        const before = await readExpense(id)
        const t = PLAIN[theirKind](await draftOf(before), 'their')
        const r = await writePlain(t, before)
        if (r.e) throw r.e
        await q(`update expenses set updated_at = updated_at + interval '1 millisecond' where id=$1`, [id])
        const storedRow = await readExpense(id)
        if (theirKind !== 'nothing') { const stale = await save({ description: mine.description }, null, id, baseRow.updated_at); ok(`editor: saves ${trial}: the database refuses the copy they saved over`, stale.e?.hint === 'stale', stale.e?.message ?? stale.r) }
        const theirs = await draftOf(storedRow)
        const merged = R.rebase(base, mine, theirs, Object.fromEntries(['description', 'paymentDate', 'paidBy', 'category', 'money'].map(k => [k, pickSide])), nameOf)
        tally.conflicts += merged.conflicts.length ? 1 : 0
        // The oracle: each field is mine where I changed it (and, where they changed it too, I kept mine); otherwise it is theirs.
        const after = (b, m, th) => (m === b ? th : th === b || th === m ? m : pickSide === 'mine' ? m : th)
        const key = { description: d => d.description, paid_by: d => d.paidBy, payment_date: d => d.paymentDate, category: d => d.category, money: d => R.moneyKey(d) }
        const keys = Object.fromEntries(Object.entries(key).map(([f, k]) => [f, after(k(base), k(mine), k(theirs)) === k(theirs) ? 'theirs' : 'mine']))
        const myRows = PAY.buildSplitRows(mine, Number(mine.amount), { fx_rate: null }, 'GBP')
        const myFacts = { description: mine.description, paid_by: mine.paidBy, payment_date: mine.paymentDate, category: mine.category, money: JSON.stringify([Number(mine.amount), [...myRows].sort((a, b) => a.user_id.localeCompare(b.user_id)).map(x => [x.user_id, x.amount])]) }
        expected = Object.fromEntries(Object.entries(keys).map(([f, side]) => [f, side === 'theirs' ? facts(storedRow)[f] : myFacts[f]]))
        base = theirs; baseRow = storedRow; mine = merged.draft
      }
      if (rounds === 2) tally.twice++
      const stored = await readExpense(id)
      const out = await writePlain(mine, stored)
      if (out.e) { ok(`editor: saves ${trial}: accepted (${myKind} over ${acted})`, false, out.e.message); continue }
      tally.plain++
      eq(`editor: saves ${trial}: mine "${myKind}" over theirs "${acted}" keeping ${pickSide}: only my change is written`, facts(await readExpense(id)), expected)
    }

    // ---- the items route
    const newReceipt = async () => (await mkExpense({ trip: TRIP, payer: ME, amount: 60, currency: 'GBP', desc: 'Dinner', tagged: [ME, BO, CY], lines: [['soup', 1, 10], ['fish', 1, 20], ['wine', 1, 30]] })).id
    const ITEMS = {
      nothing: ed => ed,
      tip: (ed, who) => editItems(ed, it => ({ ...it, adjustments: { ...it.adjustments, tipMinor: who === 'their' ? 600 : 900 } })),
      price: (ed, who) => price(ed, 1, who === 'their' ? '25' : '27'),
      otherPrice: ed => price(ed, 0, '12'),
      add: (ed, who) => editItems(ed, it => { const next = I.addLineItem(it); const l = next.lineItems.at(-1); return I.setLineAmount({ ...next, lineItems: next.lineItems.map(v => (v === l ? { ...v, nameOriginal: who + ' dessert' } : v)) }, l.lineNumber, 'lineTotal', '9') }),
      drop: ed => editItems(ed, it => I.removeLineItem(it, it.lineItems[1].lineNumber)),
      payer: (ed, who) => run(ed, { type: 'edit', patch: { paidBy: U(who === 'their' ? BO : CY) } }),
      title: (ed, who) => run(ed, { type: 'edit', patch: { description: who + ' dinner' } }),
    }
    const lineFacts = draft => draft.items.lineItems.map(l => [l.existingLineItemId ?? null, l.nameOriginal, Number(l.lineTotal)])
    const writeItems = async ed => {
      const s = await itemsSave(ed)
      const header = R.changedOnly(RUN.toRpcHeader(s.payload), ed.editing)
      return call(ME, `select reitemize_expense($1,$2::jsonb,$3::jsonb,false,$4::timestamptz) j`, [ed.editing.id, JSON.stringify(header), JSON.stringify(RUN.toRpcLines(s.lines)), ed.editing.updated_at])
    }
    const itemKinds = Object.keys(ITEMS)
    for (let trial = 0; trial < 120; trial++) {
      const id = await newReceipt()
      let ed = await openEditor(id)
      let base = ed.state.draft
      const myKind = itemKinds[n(itemKinds.length)]
      let mine = ITEMS[myKind](ed, 'my').state.draft
      const pickSide = rand() < 0.5 ? 'mine' : 'theirs'
      const acted = []
      const rounds = 1 + (rand() < 0.3 ? 1 : 0)
      let expected = null
      for (let round = 0; round < rounds; round++) {
        // Dropping and pricing by position assume the three original lines.
        const theirKind = round ? ['nothing', 'tip', 'payer', 'title', 'add'][n(5)] : itemKinds[n(itemKinds.length)]
        acted.push(theirKind)
        const r = await writeItems(ITEMS[theirKind](await openEditor(id), round ? 'their' : 'their'))
        if (r.e) throw r.e
        const stored = await openEditor(id)
        const theirs = stored.state.draft
        const ids = ['description', 'paidBy', 'money', 'people', 'adjustments', ...base.items.lineItems.map(l => l.existingLineItemId).filter(Boolean)]
        const merged = R.rebase(base, mine, theirs, Object.fromEntries(ids.map(k => [k, pickSide])), nameOf)
        tally.conflicts += merged.conflicts.length ? 1 : 0
        const after = (b, m, th) => (m === b ? th : th === b || th === m ? m : pickSide === 'mine' ? m : th)
        const by = d => new Map(d.items.lineItems.filter(l => l.existingLineItemId).map(l => [l.existingLineItemId, [l.nameOriginal, Number(l.lineTotal)]]))
        const [b, m, th] = [by(base), by(mine), by(theirs)]
        const lines = []
        for (const key of new Set([...b.keys(), ...th.keys()])) {
          const chosen = after(JSON.stringify(b.get(key) ?? null), JSON.stringify(b.has(key) ? m.get(key) ?? null : null), JSON.stringify(th.get(key) ?? null))
          const v = b.has(key) ? JSON.parse(chosen) : th.get(key)
          if (v) lines.push(v)
        }
        lines.push(...mine.items.lineItems.filter(l => !l.existingLineItemId).map(l => [l.nameOriginal, Number(l.lineTotal)]))
        expected = {
          description: after(base.description, mine.description, theirs.description),
          paid_by: after(base.paidBy, mine.paidBy, theirs.paidBy),
          tip: after(base.items.adjustments.tipMinor, mine.items.adjustments.tipMinor, theirs.items.adjustments.tipMinor),
          lines: lines.map(l => JSON.stringify(l)).sort(),
        }
        base = theirs; mine = merged.draft; ed = stored
      }
      if (rounds === 2) tally.twice++
      const out = await writeItems({ ...ed, state: { ...ed.state, draft: mine } })
      if (out.e) { ok(`editor: saves items ${trial}: accepted (${myKind} over ${acted})`, false, out.e.message); continue }
      tally.items++
      const got = (await openEditor(id)).state.draft
      eq(`editor: saves items ${trial}: mine "${myKind}" over theirs "${acted}" keeping ${pickSide}: only my change is written`,
        { description: got.description, paid_by: got.paidBy, tip: got.items.adjustments.tipMinor, lines: lineFacts(got).map(l => JSON.stringify([l[1], l[2]])).sort() }, expected)
    }
    ok(`editor: saves: every case was met ${JSON.stringify(tally)}`, tally.plain > 150 && tally.items > 100 && tally.conflicts > 40 && tally.twice > 50, tally)
  }

  // ---- split -> items -> split -> items, with the amounts read back ----------------------------------------------------------------------------
  {
    for (const u of EVERY) await setActive(u, true)
    const stampOf = async id => (await q(`select updated_at::text s from expenses where id=$1`, [id]))[0].s
    const splitsOf = async id => (await q(`select user_id::text u, amount::float a from expense_splits where expense_id=$1 order by user_id`, [id])).map(r => [r.u, r.a])
    const linesOf = async id => (await q(`select name_original n, total_amount::float t from expense_line_items where expense_id=$1 order by line_number`, [id])).map(r => [r.n, r.t])
    const amountOf = async id => (await q(`select amount::float a from expenses where id=$1`, [id]))[0].a
    const save = (payload, splits, id, stamp) => call(ME, `select save_expense($1::jsonb,$2::jsonb,$3,$4::timestamptz)`, [JSON.stringify(payload), splits ? JSON.stringify(splits) : null, id, stamp])
    const three = a => [ME, BO, CY].map((u, i) => ({ user_id: U(u), amount: a[i], split_type: 'equal' }))
    const newPlain = async () => {
      const id = (await q(`select gen_random_uuid()::text i`))[0].i
      const r = await save({ trip_id: TRIP, paid_by: U(ME), amount: 60, currency: 'GBP', description: 'Taxi', category: 'transport', payment_date: '2027-02-02' }, three([20, 20, 20]), id, null)
      if (r.e) throw r.e
      return id
    }
    const typed = (ed, rows) => rows.reduce((acc, [name, total]) => editItems(acc, it => {
      const next = it.lineItems.length === 1 && !it.lineItems[0].lineTotal ? it : I.addLineItem(it)
      const l = next.lineItems.at(-1)
      return I.setLineAmount({ ...next, lineItems: next.lineItems.map(v => (v === l ? { ...v, nameOriginal: name } : v)) }, l.lineNumber, 'lineTotal', total)
    }), ed)
    const toItems = async (id, rows) => {
      const ed = typed(run(await openEditor(id), { type: 'openItems' }), rows)
      return reitemiseAt(ed, await itemsSave(ed), ed.editing.updated_at)
    }
    /** The component's conversion back: the whole plain expense and its split, guarded by the version. */
    const plainAgain = async (id, extra = {}) => {
      let ed = await openEditor(id)
      ed = run(ed, { type: 'edit', patch: { splitMode: 'equal', splitEntries: [] } })
      const draft = P.asSeen(ed.state.draft, P.allowedPeople(ed.editing, ed.active))
      const full = PAY.buildExpensePayload({ ...draft, participantIds: [ME, BO, CY].map(U) }, Number(draft.amount), ed.editing.receipt_url, null, { includeParticipantIds: false })
      const splits = PAY.buildSplitRows({ ...draft, participantIds: [ME, BO, CY].map(U) }, Number(draft.amount), { fx_rate: null }, 'GBP')
      return call(ME, `select convert_to_plain_expense($1,$2::jsonb,$3::jsonb,$4::timestamptz)`, [id, JSON.stringify({ ...full, ...extra }), JSON.stringify(splits), ed.editing.updated_at])
    }
    const id = await newPlain()
    for (const [round, rows, total, each] of [[1, [['out', '40'], ['back', '26']], 66, 22], [2, [['meal', '50'], ['wine', '31']], 81, 27]]) {
      const there = await toItems(id, rows)
      eq(`editor: round ${round}: split to items is written`, [there.e?.message ?? null, await amountOf(id), await linesOf(id), await splitsOf(id)], [null, total, rows.map(([n, t]) => [n, Number(t)]), []])
      // What the current-look app still sends, and this editor no longer does: refused, nothing changed.
      const refused = await plainAgain(id, { status: null, ai_parsed: false })
      eq(`editor: round ${round}: items to split with status and ai_parsed is refused`, [refused.e?.hint, (await linesOf(id)).length], ['bad_expense', rows.length])
      const back = await plainAgain(id)
      eq(`editor: round ${round}: items to split is written`, [back.e?.message ?? null, await amountOf(id), await linesOf(id), await splitsOf(id)], [null, total, [], [ME, BO, CY].map(u => [U(u), each])])
    }

    // ---- another person's write between the last read and the write, on every route: refused, theirs stands -------------------------------------
    const newReceipt = async () => (await mkExpense({ trip: TRIP, payer: ME, amount: 75, currency: 'GBP', desc: 'Dinner', tagged: [ME, BO, CY], lines: [['soup', 1, 10], ['fish', 1, 20], ['wine', 1, 45]] })).id
    const editLines = async (id, fn) => { const ed = editItems(await openEditor(id), fn); const r = await reitemiseAt(ed, await itemsSave(ed), ed.editing.updated_at); if (r.e) throw r.e }
    const rename = async id => { const r = await save({ description: 'renamed by them' }, null, id, await stampOf(id)); if (r.e) throw r.e }
    const OTHERS = {
      items: {
        'adds a £9 line': id => editLines(id, it => { const next = I.addLineItem(it); const l = next.lineItems.at(-1); return I.setLineAmount({ ...next, lineItems: next.lineItems.map(v => (v === l ? { ...v, nameOriginal: 'dessert' } : v)) }, l.lineNumber, 'lineTotal', '9') }),
        're-prices wine £45 to £30': id => editLines(id, it => I.setLineAmount(it, it.lineItems[2].lineNumber, 'lineTotal', '30')),
        'renames': rename,
        'claims': async id => { const line = (await q(`select id::text from expense_line_items where expense_id=$1 order by line_number limit 1`, [id]))[0].id; const r = await SET(ME, id, [{ line_item_id: line, user_ids: [U(BO)] }]); if (r.e) throw r.e },
        "says That's everything": async id => { const r = await call(CY, `select respond_to_receipt($1,'done')`, [id]); if (r.e) throw r.e },
        'shares the leftovers': async id => { const r = await SHARE(ME, id, 'everyone'); if (r.e) throw r.e },
      },
      plain: {
        renames: rename,
        'changes the split': async id => { const r = await save({ description: 'Taxi' }, [ME, BO, CY].map((u, i) => ({ user_id: U(u), amount: [30, 10, 20][i], split_type: 'custom' })), id, await stampOf(id)); if (r.e) throw r.e },
        'turns it into items': async id => { const r = await toItems(id, [['theirs', '90']]); if (r.e) throw r.e },
      },
    }
    const state = async id => JSON.stringify([await q(`select description, amount::float a, paid_by::text p, updated_at::text u from expenses where id=$1`, [id]), await linesOf(id), await splitsOf(id), await q(`select user_id::text u, quantity_claimed::float n from expense_item_claims where expense_id=$1 order by 1, 2`, [id])])
    /** My save, worked out from what I read; it is returned as a function so that somebody else can act between the two. */
    const ROUTES = {
      'items: header only (save_expense)': ['items', async id => { const at = await stampOf(id); return () => save({ description: 'mine' }, null, id, at) }],
      'items: lines (reitemize_expense)': ['items', async id => { const ed = editItems(await openEditor(id), it => ({ ...it, adjustments: { ...it.adjustments, tipMinor: 900 } })); const s = await itemsSave(ed); return () => reitemiseAt(ed, s, ed.editing.updated_at) }],
      'items to split (convert_to_plain_expense)': ['items', async id => { const at = await stampOf(id); return () => call(ME, `select convert_to_plain_expense($1,$2::jsonb,$3::jsonb,$4::timestamptz)`, [id, JSON.stringify({ description: 'mine', amount: 75 }), JSON.stringify(three([25, 25, 25])), at]) }],
      'plain: header or split (save_expense)': ['plain', async id => { const at = await stampOf(id); return () => save({ description: 'mine' }, three([20, 20, 20]), id, at) }],
      'split to items (reitemize_expense)': ['plain', async id => { const ed = typed(run(await openEditor(id), { type: 'openItems' }), [['mine', '60']]); const s = await itemsSave(ed); return () => reitemiseAt(ed, s, ed.editing.updated_at) }],
    }
    let tried = 0
    for (const [route, [kind, prepare]] of Object.entries(ROUTES)) {
      for (const [what, act] of Object.entries(OTHERS[kind])) {
        const x = kind === 'items' ? await newReceipt() : await newPlain()
        const write = await prepare(x)
        await act(x)
        const theirs = await state(x)
        const out = await write()
        // A conversion of claimed items is refused either way; what matters is that nothing of theirs is lost.
        eq(`editor: between my read and my write on "${route}", somebody ${what}: refused and theirs stands`, [out.e?.hint, await state(x) === theirs], ['stale', true])
        tried++
      }
    }
    ok(`editor: every route met every other write (${tried})`, tried === 24, tried)
    // A tab open on today's front end sends no version and is taken as before.
    const old = await openEditor(await newReceipt())
    await rename(old.editing.id)
    ok('editor: without a version the save is taken as before', !(await reitemise(old, await itemsSave(old), false)).e)
  }

  // ---- a three-way yen split in both modes: the trip-currency figure the editor shows is the one the ledger counts --------------------------
  {
    for (const u of EVERY) await setActive(u, true)
    const LEDGER = await vite.ssrLoadModule('/src/lib/money/ledger.ts')
    const freshTrip = async () => {
      const id = (await q(`select gen_random_uuid()::text i`))[0].i
      await q(`insert into trips(id, name, location, base_currency, created_by, start_date, end_date) values ($1,'yen','x','GBP',$2,'2027-02-01','2027-02-10')`, [id, U(ME)])
      for (const u of [ME, BO, CY]) await q(`insert into trip_participants(trip_id, user_id, role, active) values ($1,$2,$3,true) on conflict do nothing`, [id, U(u), u === ME ? 'organizer' : 'participant'])
      return id
    }
    const owes = async trip => Object.fromEntries((await q(`select user_id::text u, (-net_minor)::int a from trip_ledger_minor($1) where user_id <> $2`, [trip, U(ME)])).map(r => [r.u, r.a]))
    const others = m => Object.fromEntries([BO, CY].map(u => [U(u), m.get(U(u))]))

    // plain
    const plainTrip = await freshTrip()
    const splits = [ME, BO, CY].map((u, i) => ({ user_id: U(u), amount: i ? 333 : 334, split_type: 'equal', base_currency_amount: i ? 1.67 : 1.67 }))
    const saved = await call(ME, `select save_expense($1::jsonb,$2::jsonb,gen_random_uuid(),null)`, [JSON.stringify({ trip_id: plainTrip, paid_by: U(ME), amount: 1000, currency: 'JPY', description: 'yen', category: 'food', payment_date: '2027-02-02', fx_rate: 0.005, base_currency_amount: 5, rate_source: 'manual' }), JSON.stringify(splits)])
    ok('editor: yen plain split saved', !saved.e, saved.e?.message)
    const shownPlain = C.plainBases({ total: 1000, splits: splits.map(r => ({ userId: r.user_id, minor: r.amount })), payer: U(ME), currency: 'JPY', base: 'GBP', rate: 0.005 })
    eq('editor: three-way yen, plain split: shown in pounds as the ledger counts it', others(shownPlain), await owes(plainTrip))

    // by items: one item the whole table shares
    const itemsTrip = await freshTrip()
    const x = await mkExpense({ trip: itemsTrip, payer: ME, amount: 1000, currency: 'JPY', desc: 'yen', tagged: [ME, BO, CY], lines: [['table', 1, 1000]] })
    await q(`update expense_line_items set shared_by_all = true where id = $1`, [x.lines[0]])
    await q(`select public._receipt_resplit_table_items($1)`, [x.id])
    await q(`update expenses set fx_rate = 0.005, rate_source = 'manual', base_currency_amount = 5, ai_parsed = true, status = coalesce(status, 'unallocated') where id = $1`, [x.id])
    const row = await readExpense(x.id)
    const parts = E.receiptClaimParts({ lines: row.line_items, claims: row.claims, currency: 'JPY', paidBy: U(ME), people: row.participant_ids, trip: await tripPeople(), confirmationEnabled: false, notThere: [], next: { currency: 'JPY', paidBy: U(ME), people: 'keep', lines: row.line_items.map(l => ({ ...l, keepFromLineItemId: l.id })) } })
    const shownItems = new Map([...parts.before].map(([u, list]) => [u, list.reduce((sum, m) => sum + LEDGER.convertToBaseMinor(m, 'JPY', 'GBP', 0.005), 0)]))
    eq('editor: three-way yen, by items: shown in pounds as the ledger counts it', others(shownItems), await owes(itemsTrip))
    // The server's two ways of counting differ by a penny here; the editor shows whichever applies (a note for a later release).
    ok('editor: and the two modes differ by a penny on the server', JSON.stringify(others(shownPlain)) !== JSON.stringify(others(shownItems)), [others(shownPlain), others(shownItems)])
  }

  // ---- half shares, through the real save --------------------------------------------------------------------------------------------------------
  {
    await setActive(CY, true)
    const draft = { ...BLANK(EVERY.slice(0, 3).map(U)), amount: '100', description: 'half', splitMode: 'shares', splitEntries: [ME, BO, CY].map((n, i) => ({ userId: U(n), value: ['1', '1', '0.5'][i] })) }
    const none = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }
    const splits = PAY.buildSplitRows(draft, 100, none)
    const out = await call(ME, `select save_expense($1::jsonb,$2::jsonb,gen_random_uuid(),null) j`, [JSON.stringify({ trip_id: TRIP, ...PAY.buildExpensePayload(draft, 100, null, none) }), JSON.stringify(splits)])
    ok('editor: a split of 1, 1 and a half is saved', !out.e, out.e?.message)
    eq('editor: with the shares and amounts shown', (await q(`select user_id::text u, amount::float a, shares::float s from expense_splits where expense_id=$1 order by user_id`, [out.r?.j.id])).map(r => [r.u, r.a, r.s]), [[U(ME), 40, 1], [U(BO), 40, 1], [U(CY), 20, 0.5]])
  }

  // ---- the answer is lost: the same create again, with another amount --------------------------------------------------------------------------
  {
    await setActive(CY, true)
    const id = '33333333-0000-0000-0000-000000004800'
    const none = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }
    const sentFor = amount => {
      const draft = { ...BLANK(EVERY.slice(0, 3).map(U)), amount: String(amount), description: 'ramen', currency: 'JPY', fxRateOverride: '0.005' }
      const fx = { fx_rate: 0.005, fx_rate_date: null, base_currency_amount: amount * 0.005, rate_source: 'manual' }
      return { draft, fx, expense: PAY.buildExpensePayload(draft, amount, null, fx), splits: PAY.buildSplitRows(draft, amount, fx, 'GBP') }
    }
    const create = x => call(ME, `select save_expense($1::jsonb,$2::jsonb,$3,null) j`, [JSON.stringify({ trip_id: TRIP, ...x.expense }), JSON.stringify(x.splits), id])
    const first = sentFor(4800), second = sentFor(5200)
    const one = await create(first)
    ok('editor: ¥4,800 is saved', !one.e && one.r.j.replayed === false, one.e?.message)
    const two = await create(second)
    eq('editor: the same id with ¥5,200 is only answered "replayed"', [two.e ?? null, two.r.j.replayed], [null, true])
    let stored = await readExpense(id)
    eq('editor: and the trip still holds ¥4,800', stored.amount, 4800)
    eq('editor: which the comparison says', RP.replayDifference(stored, { expense: second.expense, splits: second.splits, manualRate: 0.005 }), ['the amount', 'the split'])
    eq('editor: and says nothing about what was sent the first time', RP.replayDifference(stored, { expense: first.expense, splits: first.splits, manualRate: 0.005 }), [])
    // "Change it": the ordinary edit, with the version it read.
    const change = version => {
      const w = WR.buildExpenseEditWrite({ kind: 'plain', expenseId: id, draft: second.draft, amountMajor: 5200, receiptUrl: null, fx: { send: second.fx, forSplits: second.fx }, baseCurrency: 'GBP', includeParticipantIds: true, expectedUpdatedAt: version, stored, sharing: true })
      return call(ME, `select save_expense($1::jsonb,$2::jsonb,$3,$4) j`, [JSON.stringify(w.expense), JSON.stringify(w.splits), id, w.expectedUpdatedAt])
    }
    eq('editor: an edit on an old version is refused', (await change('2000-01-01T00:00:00Z')).e?.hint, 'stale')
    const out = await change(stored.updated_at)
    ok('editor: "Change it" is accepted', !out.e, out.e?.message)
    stored = await readExpense(id)
    eq('editor: and there is one expense, of ¥5,200', [stored.amount, (await q(`select count(*)::int n from expenses where trip_id=$1 and description='ramen'`, [TRIP]))[0].n], [5200, 1])

    // The same for an itemised receipt.
    const rid = '33333333-0000-0000-0000-000000001234'
    const receiptFor = total => ({ e: { trip_id: TRIP, paid_by: U(ME), amount: total, currency: 'GBP', description: 'bar', category: 'food', payment_date: '2027-02-01', participant_ids: [U(ME), U(BO)], ai_parsed: true, status: 'unallocated' }, l: [{ line_number: 1, name_original: 'drinks', name_english: null, quantity: 1, unit_price: total, subtotal: total, tax_amount: 0, service_amount: 0, line_discount_amount: null, total_amount: total }] })
    const itemised = (x, code) => call(ME, `select create_itemised_expense($1::jsonb,$2::jsonb,$3,$4) j`, [JSON.stringify(x.e), JSON.stringify(x.l), code, rid])
    ok('editor: an itemised receipt is saved', !(await itemised(receiptFor(48), 'replayA1')).e)
    const again = await itemised(receiptFor(52), 'replayB2')
    eq('editor: sent again with another total: "replayed", with the first link', [again.r?.j.replayed, again.r?.j.code], [true, 'replayA1'])
    const held = await readExpense(rid)
    eq('editor: nothing differs from what was sent the first time', RP.replayDifference(held, { expense: receiptFor(48).e, lines: receiptFor(48).l, manualRate: null }), [])
    const x = receiptFor(52)
    eq('editor: and the comparison says what differs', RP.replayDifference(held, { expense: x.e, lines: x.l, manualRate: null }), ['the amount', 'the items'])
  }

  // ---- kept on the phone, then the trip moves on: the plain refusal -----------------------------------------------------------------------------
  {
    const trip = '10000000-0000-0000-0000-0000000ed171'
    await q(`insert into trips(id, name, location, base_currency, created_by, start_date, end_date) values ($1,'kept','x','GBP',$2,'2027-02-01','2027-02-10')`, [trip, U(ME)])
    for (const n of [ME, BO]) await q(`insert into trip_participants(trip_id, user_id, role, active) values ($1,$2,$3,true)`, [trip, U(n), n === ME ? 'organizer' : 'participant'])
    const send = who => call(who, `select save_expense($1::jsonb,$2::jsonb,gen_random_uuid(),null) j`, [JSON.stringify({ trip_id: trip, paid_by: U(who), amount: 10, currency: 'GBP', description: 'kept', category: 'food', payment_date: '2027-02-02' }), JSON.stringify([{ user_id: U(who), amount: 10, split_type: 'equal' }])])
    await q(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [trip, U(BO)]).catch(() => {})
    eq('editor: a kept expense from somebody since removed is refused', (await send(BO)).e?.hint, 'not_member')
    await q(`update trips set settlement_snapshot = '{}'::jsonb where id = $1`, [trip])
    eq('editor: and on a frozen trip', (await send(ME)).e?.hint, 'frozen')
  }

  await setActive(CY, true)
  await vite.close()
}
