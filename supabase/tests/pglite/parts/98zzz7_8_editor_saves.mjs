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

  const q = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const TRIP = '10000000-0000-0000-0000-0000000ed170'
  const ME = 9901, BO = 9902, CY = 9903, DEE = 9904
  const EVERY = [ME, BO, CY, DEE]
  const NAME = { [U(ME)]: 'Alex', [U(BO)]: 'Bo', [U(CY)]: 'Cy', [U(DEE)]: 'Dee' }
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
    const payload = PAY.buildItemizedExpensePayload(draft, { currency: items.currency, totalMajor: totalMinor / 100, lineItems: lines }, null, people, editing.receipt_url)
    return { payload, lines, people }
  }
  const predict = async (ed, save) => E.receiptEffects({
    lines: ed.editing.line_items, claims: ed.editing.claims, currency: ed.editing.currency, paidBy: ed.editing.paid_by, people: ed.editing.participant_ids,
    trip: await tripPeople(), confirmationEnabled: false,
    notThere: (await q(`select user_id::text u from expense_claim_responses where expense_id=$1 and response='not_there'`, [ed.editing.id])).map(r => r.u),
    next: { currency: save.payload.currency, paidBy: save.payload.paid_by, people: save.payload.participant_ids === undefined ? 'keep' : save.payload.participant_ids, lines: save.lines },
  })
  const reitemise = (ed, save, preview) => call(ME, `select reitemize_expense($1,$2::jsonb,$3::jsonb,$4) j`, [ed.editing.id, JSON.stringify(RUN.toRpcHeader(save.payload)), JSON.stringify(RUN.toRpcLines(save.lines)), preview])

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

  // ---- random receipts, random edits -----------------------------------------------------------------------------------------------------------
  {
    let seed = 20261223
    const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const n = k => Math.floor(rand() * k)
    let saves = 0, moved = 0
    for (let trial = 0; trial < 120; trial++) {
      await setActive(CY, true)
      const lines = Array.from({ length: 1 + n(3) }, (_, i) => ['d' + i, 1 + n(3), (100 + n(4000)) / 100])
      const people = rand() < 0.35 ? null : EVERY.filter(() => rand() < 0.75)
      const x = await mkExpense({ trip: TRIP, payer: ME, amount: lines.reduce((a, l) => a + l[2], 0), currency: 'GBP', desc: 'random', tagged: people && people.length ? people : null, lines })
      for (const id of x.lines) if (rand() < 0.4) await q(`update expense_line_items set shared_by_all = true where id = $1`, [id])
      await q(`select public._receipt_resplit_table_items($1)`, [x.id])
      for (const id of x.lines) if (rand() < 0.6) await SET(ME, x.id, [{ line_item_id: id, user_ids: EVERY.filter(() => rand() < 0.4).map(U) }])
      if (rand() < 0.4) await SHARE(ME, x.id, rand() < 0.5 ? 'everyone' : 'claimed')
      // Somebody says they weren't there.
      if (rand() < 0.25) await q(`insert into expense_claim_responses(expense_id, user_id, response) values ($1,$2,'not_there') on conflict do nothing`, [x.id, U([BO, CY, DEE][n(3)])]).catch(() => {}) // refused for somebody with items of their own
      if (rand() < 0.5) await setActive(CY, false)
      let ed = await openEditor(x.id)
      for (let k = n(4); k > 0; k--) {
        const items = S.shownItems(ed.state.draft)
        const pick = n(7)
        if (pick === 0) ed = price(ed, n(items.lineItems.length), String((100 + n(4000)) / 100))
        else if (pick === 1) ed = editItems(ed, it => ({ ...it, adjustments: { ...it.adjustments, tipMinor: n(500) } }))
        else if (pick === 2 && items.lineItems.length > 1) ed = editItems(ed, it => I.removeLineItem(it, it.lineItems[n(it.lineItems.length)].lineNumber))
        else if (pick === 3) ed = editItems(ed, it => { const next = I.addLineItem(it); const l = next.lineItems.at(-1); return I.setLineAmount({ ...next, lineItems: next.lineItems.map(v => (v === l ? { ...v, nameOriginal: 'new' } : v)) }, l.lineNumber, 'lineTotal', '7.00') })
        else if (pick === 4) ed = run(ed, { type: 'edit', patch: { paidBy: U([ME, BO, DEE][n(3)]) } })
        else {
          const allowed = P.allowedPeople(ed.editing, ed.active)
          const who = allowed[n(allowed.length)]
          ed = tick(ed, ids => (ids.includes(who) ? ids.filter(u => u !== who) : [...ids, who]))
        }
      }
      const items = S.shownItems(ed.state.draft)
      const allowed = P.allowedPeople(ed.editing, ed.active)
      if (P.nobodyChosen(S.peopleAtMeal(ed.state.draft), allowed) || I.draftTotalMinor(items) <= 0 || I.validateDraftLines(items).length) continue
      // only the payer may be changed by the payer, an organiser or whoever added it: Alex is the organiser here
      const out = await saveAndCompare('random ' + trial, ed)
      if (out) { saves++; if (out.changed.length) moved++ }
    }
    ok(`editor: random: enough saves (${saves}) and enough that moved money (${moved})`, saves > 80 && moved > 30, [saves, moved])
  }
  await setActive(CY, true)
  await vite.close()
}
