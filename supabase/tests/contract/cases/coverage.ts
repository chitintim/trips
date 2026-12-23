/**
 * The class stays closed, per CALL SITE (`sites.ts`): every place in `src/` that calls a database function or writes a table must have been reached by a case,
 * and what it sent is held against `shapes.json` (every key, and its JSON type, nested ones included): a field added, dropped or retyped anywhere on the way to
 * the database fails here even when the database would swallow it (a defaulted argument, a key inside a JSON value). After an intended change:
 *   UPDATE_SHAPES=1 npx vitest run --config supabase/tests/contract/vitest.config.ts     and read the diff.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import list from '../../lib/client-rpcs.json'
import { ROOT } from '../../lib/base.mjs'
import { scanSites, type Site } from '../sites'
import type { Call } from '../pgSupabase'

const SHAPES = path.join(ROOT, 'supabase/tests/contract/shapes.json')

/** Call sites whose function, table or operation is only known when the app runs. Each still has to be reached by a case. */
const DYNAMIC: Record<string, string> = {
  'src/features/chat/lib/applyProposal.ts#applyAction unknown from(?).delete': 'a delete suggestion: the table comes from DELETE_TABLES',
  'src/features/chat/lib/applyProposal.ts#undoCreatedEntity unknown from(?).delete': 'Undo: the table of the row just made',
  'src/features/chat/lib/chatApi.ts#callRpc unknown rpc(?)': 'wrapper; its callers name the function and are sites',
  'src/features/chat/lib/chatSettings.ts#callOrThrow unknown rpc(?)': 'wrapper; its callers name the function and are sites',
  'src/lib/callRpc.ts#callRpc unknown rpc(?)': 'wrapper; its callers name the function and are sites',
  'src/lib/queries/atomicSaves.ts#atomicRpc unknown rpc(?)': 'wrapper; its callers name the function and are sites',
  'src/lib/queries/moneyRpc.ts#moneyRpc unknown callRpc(?)': 'wrapper; its callers name the function and are sites',
  'src/lib/queries/useExpenses.ts#callRpc unknown rpc(?)': 'wrapper; its callers name the function and are sites',
  'src/features/trip-lifecycle/lib/useTripLifecycle.ts#rpc unknown callRpc(?)': 'wrapper; its callers name the function and are sites',
  'src/features/aiUsage/lib/useAiUsage.ts#defaultRpc unknown .rpc not called here': 'the default client method; the call that uses it names the function and is a site',
  'src/features/chat/lib/chatSettings.ts#defaultRpc unknown .rpc not called here': 'the default client method; the calls that use it name the function and are sites',
  'src/lib/queries/insertIdempotent.ts#insertIdempotent unknown from(?).insert': 'helper; its callers name the table and are sites',
  'src/lib/queries/insertIdempotent.ts#insertIdempotent unknown from(?).insert (2)': 'helper; its callers name the table and are sites',
  'src/lib/queries/insertIdempotent.ts#updateChecked unknown from(?).update': 'helper; its callers name the table and are sites',
  'src/lib/queries/insertIdempotent.ts#deleteChecked unknown from(?).delete': 'helper; its callers name the table and are sites',
}

/** Sites no case reaches, or places that only hand the client's method on: each with why that is acceptable. */
const EXCUSED: Record<string, string> = {
  'src/features/plan/lib/myPlanItems.ts#saveMyPlanItem unknown .rpc not called here': 'bound client method; the call on the next line names the function and is a site',
  'src/features/account/components/ProfileSettings.tsx#table unknown from(?)': 'local `table(name)` helper, used for reads; a write through it is its own site',
  'src/features/account/lib/myData.ts#table unknown from(?)': 'local `table(name)` helper of the data export, which only reads; a write through it is its own site',
  'src/lib/queries/insertIdempotent.ts#table unknown from(?)': 'local `table(name)` helper; its uses are listed above',
}

const covers = (site: Site, c: Call) =>
  !c.error && !!c.sites?.includes(site.at) &&
  (site.kind === 'unknown' || (site.kind === 'rpc' ? c.kind === 'rpc' && c.name === site.name : c.kind === 'table' && c.name === site.name && c.op === site.op))

/** `path:type` for everything sent, keys that are ids or dates made anonymous. */
function shape(v: unknown, at: string, out: Set<string>) {
  if (Array.isArray(v)) { out.add(`${at}:array`); for (const x of v) shape(x, `${at}[]`, out) }
  else if (v && typeof v === 'object') {
    out.add(`${at}:object`)
    for (const [k, x] of Object.entries(v)) shape(x, `${at}.${/^[0-9a-f]{8}-[0-9a-f-]{27}$|^\d{4}-\d\d-\d\d/.test(k) ? '<key>' : k}`, out)
  } else out.add(`${at}:${v === null ? 'null' : typeof v}`)
}

export function coverage(calls: Call[]) {
  describe('coverage', () => {
    const sites = scanSites()
    const reached = (s: Site) => calls.filter((c) => covers(s, c))

    it('every place that calls a database function or writes a table has been run against the database', () => {
      const missing = sites.filter((s) => s.kind !== 'unknown' && !EXCUSED[s.key] && !reached(s).length).map((s) => `${s.key}  (${s.at})`)
      expect(missing).toEqual([])
      expect(list.src.filter((name) => !calls.some((c) => !c.error && c.kind === 'rpc' && c.name === name))).toEqual([])
    })

    it('every call whose target cannot be read from the code is listed with a reason, and reached', () => {
      const unknown = sites.filter((s) => s.kind === 'unknown')
      expect(unknown.filter((s) => !DYNAMIC[s.key] && !EXCUSED[s.key]).map((s) => `${s.key}  (${s.at})`)).toEqual([])
      expect(unknown.filter((s) => DYNAMIC[s.key] && !reached(s).length).map((s) => `${s.key}  (${s.at})`)).toEqual([])
      expect([...Object.keys(DYNAMIC), ...Object.keys(EXCUSED)].filter((k) => !sites.some((s) => s.key === k))).toEqual([])
    })

    it('every place sends what it sent before: the same keys, the same JSON types', () => {
      const now: Record<string, string[]> = {}
      for (const s of sites) {
        if (s.kind === 'unknown') continue
        const out = new Set<string>()
        for (const c of reached(s)) shape(c.args, 'sent', out)
        now[s.key] = [...out].sort()
      }
      if (process.env.UPDATE_SHAPES) fs.writeFileSync(SHAPES, JSON.stringify(now, null, 1) + '\n')
      expect(now).toEqual(JSON.parse(fs.readFileSync(SHAPES, 'utf8')))
      console.log(`contract coverage: ${sites.filter((s) => s.kind !== 'unknown').length} call sites, ${list.src.length} database functions`)
    })

    it('no case types a call to the database itself: each goes through the app\'s code', () => {
      const dir = path.join(ROOT, 'supabase/tests/contract/cases')
      const typed = fs.readdirSync(dir).flatMap((f) => (fs.readFileSync(path.join(dir, f), 'utf8').match(/\bsb\s*\.\s*(rpc|from)\b/g) && f !== 'coverage.ts' ? [f] : []))
      expect(typed).toEqual([])
    })
  })
}
