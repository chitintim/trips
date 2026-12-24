/**
 * An undecided trip's stored dates are a placeholder (review 143 item 12; security review S1): no path that builds model input may send them, or anything
 * worked out from them (a week before, a due date, "2 days before the trip"). Every read tool, the to-do digest, the trip block of the prompt, the
 * propose tools that date things, and the tidy-up's snapshot are run on one such trip. The last two tests fail when a new model caller, or a new file
 * that reads a trip's dates, appears without being looked at here.
 *
 * Run: npx -y deno test --no-lock --node-modules-dir=none -A supabase/functions/trip-chat/tools/undecidedDates.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { tripBlock } from '../prompt.ts'
import { tripForSnapshot } from '../../reorganize-plan/snapshotTrip.ts'
import { READ_TOOLS } from './read/index.ts'
import { computeMyTodoDigest } from './read/todos.ts'
import * as R from './read/testing.ts'
import * as P from './propose/testing.ts'
import { PROPOSE_TOOLS } from './propose/index.ts'

const PENDING = { dates_pending: true }
// within 90 days of the tests' "today", so the travel to-do is there
const DATES = { start_date: '2027-01-19', end_date: '2027-01-25' }
/** The placeholder, its week before and after, in every way the functions write a date; and words that place something against it. */
const PLACEHOLDER = /2027-01|2027-02|\b(1[2-9]|2[0-9]|3[01]|1) Jan\b|January|days? (before|after) the trip/i

const clean = (what: string, value: unknown) => {
  const found = PLACEHOLDER.exec(JSON.stringify(value) ?? '')
  assert(!found, `${what} sent "${found?.[0]}": ${JSON.stringify(value).slice(Math.max(0, (found?.index ?? 0) - 120), (found?.index ?? 0) + 80)}`)
}

function undecidedDb() {
  const db = R.baseDb()
  Object.assign(db.tables.trips[0], DATES, { chase_settings: PENDING })
  db.tables.trip_essentials = [{ trip_id: R.IDS.trip, kind: 'wifi', label: 'Cabin Wi-Fi', sort: 0 }]
  db.tables.trip_actions.push({ id: '00000000-0000-4000-8000-00000000f001', trip_id: R.IDS.trip, title: 'Pack boots', notes: null, assigned_to: R.IDS.tim, completed_at: null, completed_by: null, deadline_kind: 'before_trip', due_date: null, section_id: null, created_by: R.IDS.tim, created_at: '2026-11-01T00:00:00Z', who_mode: null })
  return db
}
const ctxFor = (who: 'tim' | 'sam') => {
  const ctx = R.makeCtx(undecidedDb(), who)
  ctx.trip.chase_settings = PENDING
  return ctx
}

Deno.test('the prompt\'s trip block', () => {
  const ctx = ctxFor('tim')
  clean('tripBlock', tripBlock(ctx.trip, ctx.roster, 'Planning', R.NOW))
})

/** The arguments a tool cannot do without; every other one is null. */
const ARGS: Record<string, Record<string, unknown>> = {
  list_questions: { state: 'all' }, get_question: { question_id: R.IDS.dinner }, get_receipt: { expense_id: R.IDS.pizza }, get_changes: { since: '7d' }, search_places: { query: 'cafe' },
}

for (const tool of READ_TOOLS) {
  Deno.test(`read tool: ${tool.name}`, async () => {
    for (const who of ['tim', 'sam'] as const) {
      const args = Object.fromEntries(Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}).map((k) => [k, null]))
      const res = await tool.run({ ...args, ...ARGS[tool.name] }, ctxFor(who))
      clean(`${tool.name} (${who})`, res.content)
    }
  })
}

Deno.test('the to-do digest', async () => {
  for (const who of ['tim', 'sam'] as const) {
    const digest = await computeMyTodoDigest(ctxFor(who))
    assert(digest && digest.count > 0)
    clean('digest', digest)
  }
})

const propose = (name: string) => PROPOSE_TOOLS.find((t) => t.name === name)!

async function proposed(name: string, args: Record<string, unknown>) {
  const tables = P.baseTables()
  Object.assign(tables.trips[0], DATES, { chase_settings: PENDING })
  tables.trip_actions[0] = { ...tables.trip_actions[0], created_by: P.ME, deadline_kind: 'before_trip', due_date: null }
  const h = P.organiser({ tables, trip: { ...DATES, chase_settings: PENDING } })
  const res = await propose(name).run(args, h.ctx)
  assert(h.emitted.length === 1, `${name} made no card: ${JSON.stringify(res.content)}`)
  clean(name, [res.content, h.emitted])
}

Deno.test('propose a to-do "before the trip"', () => proposed('propose_add_todo', { title: 'Pack', notes: null, who: 'me', person_id: null, due: 'before_trip', due_date: null, question_id: null }))

Deno.test('propose a change to a "before the trip" to-do', () => proposed('propose_edit_todo', { todo_ref: { source: 'action', id: P.TODO_MINE }, title: 'Book the ferry', due: 'keep', due_date: null }))

Deno.test('propose a dated thing on the plan: nothing places it against the placeholder', () =>
  proposed('propose_add_plan_item', { title: 'Dinner', date: '2026-12-01', start_time: null, end_time: null, for: 'everyone', notes: null }))

Deno.test('propose a journey: nothing places it against the placeholder', () =>
  proposed('propose_set_my_travel', { direction: 'arrival', leg: 'main', title: null, date: '2026-12-01', time: '10:00', flight_ref: null, airport_code: null, set_off_date: null, set_off_time: null, home_date: null, home_time: null }))

Deno.test('the tidy-up snapshot', () => {
  const t = tripForSnapshot({ name: 'Trip', location: 'Somewhere', base_currency: 'GBP', chase_settings: PENDING, ...DATES })
  clean('reorganize snapshot', t)
  assertEquals(tripForSnapshot({ name: 'Trip', location: null, base_currency: 'GBP', chase_settings: null, ...DATES }), { name: 'Trip', location: null, base_currency: 'GBP', ...DATES })
})

async function sources(dir: URL, out: Array<[string, string]> = [], prefix = ''): Promise<Array<[string, string]>> {
  for await (const e of Deno.readDir(dir)) {
    if (e.isDirectory) await sources(new URL(`${e.name}/`, dir), out, `${prefix}${e.name}/`)
    else if (e.name.endsWith('.ts') && !/\.test\.ts$|testing\.ts$|fixtures\.ts$|scenario\.ts$/.test(e.name)) out.push([prefix + e.name, await Deno.readTextFile(new URL(e.name, dir))])
  }
  return out
}
const FUNCTIONS = new URL('../../', import.meta.url)

Deno.test('the functions that call a model are the ones looked at', async () => {
  const callers = new Set((await sources(FUNCTIONS)).filter(([f, text]) => !f.startsWith('_shared/') && /import \{[^}]*\bcreateMessage\w*/.test(text)).map(([f]) => f.split('/')[0]))
  // ingest and parse-receipt read no trip dates; nudge-draft reads the trip's name and place only
  assertEquals([...callers].sort(), ['ingest', 'nudge-draft', 'parse-receipt', 'reorganize-plan', 'trip-chat'])
})

Deno.test('the files that read a trip\'s dates, among those that build model input, are the ones looked at', async () => {
  const readers = (await sources(FUNCTIONS))
    .filter(([f, text]) => /^(trip-chat|reorganize-plan|nudge-draft|ingest|parse-receipt)\//.test(f) && /\b(trip|data\.trip|ctx\.trip)\??\.(start_date|end_date)\b|from\('trips'\)\.select\([^)]*start_date|modelDates\(row\)/.test(text))
    .map(([f]) => f).sort()
  assertEquals(readers, [
    'reorganize-plan/index.ts', // selects the row, and hands it to tripForSnapshot
    'reorganize-plan/snapshotTrip.ts', // through modelDates
    'trip-chat/context.ts', // loads the row
    'trip-chat/flags.ts', // which trips the assistant is on for: nothing is sent
    'trip-chat/tools/propose/addTodo.ts', // the card's label asks modelDates; the date itself only decides whether there are reminders
    'trip-chat/tools/propose/common.ts', // the stage only
    'trip-chat/tools/propose/tripDates.ts', // no note against an undecided trip
    'trip-chat/tools/read/shared.ts', // the stage only
  ])
})
