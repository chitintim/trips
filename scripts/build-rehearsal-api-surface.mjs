// Builds the rollback-only rehearsal for the API-surface migration (W1-B) from the migration + supabase/rehearsal/rehearsal_api_surface.template.sql.
// The migration is embedded VERBATIM and the grant lists are READ OUT OF IT, so the rehearsal can never drift from the migration.
// Re-run after ANY edit of the migration or the template:  node scripts/build-rehearsal-api-surface.mjs
//   20261221090000_api_surface_hardening.sql + rehearsal_api_surface.template.sql -> supabase/rehearsal/20261221090000_api_surface_rehearsal.sql
// (A fuller registration in scripts/build-rehearsal.mjs would be one more block like its section 6; that file is shared, so this builder stands on its own.)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261221090000_api_surface_hardening.sql'), 'utf8')
let tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_api_surface.template.sql'), 'utf8')
const md5 = JSON.parse(fs.readFileSync(rel('supabase/rehearsal/api_surface_live_md5.json'), 'utf8'))

if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, '').replace(/\$\w+\$[\s\S]*?\$\w+\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')

const list = name => {
  const m = new RegExp(`v_${name} text\\[\\] := ARRAY\\[([\\s\\S]*?)\\n  \\];`).exec(mig)
  if (!m) throw new Error(`grant list v_${name} not found in the migration`)
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1])
}
const L = { anon: list('anon'), auth: list('auth'), svc: list('svc'), trig: list('trig') }
const rows = (names, a, u, s) => names.map(n => `        ('${n}', ${a}, ${u}, ${s})`)
const matrix = [...rows(L.anon, 'true', 'true', 'true'), ...rows(L.auth, 'false', 'true', 'true'), ...rows(L.svc, 'false', 'false', 'true'), ...rows(L.trig, 'false', 'false', 'NULL::boolean')]
const names = [...L.anon, ...L.auth, ...L.svc, ...L.trig].map(n => `        ('${n}')`)
const md5rows = Object.entries(md5).map(([n, h]) => `        ('${n}', '${h}')`)

const tags = { '@@MD5_VALUES@@': md5rows.join(',\n'), '@@MATRIX_VALUES@@': matrix.join(',\n'), '@@NAME_VALUES@@': names.join(',\n') }
for (const tag of ['@@MIGRATION@@', ...Object.keys(tags)]) if (!tpl.includes(tag)) throw new Error(`the template lacks ${tag}`)
for (const [tag, value] of Object.entries(tags)) tpl = tpl.split(tag).join(value)
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
const out = rel('supabase/rehearsal/20261221090000_api_surface_rehearsal.sql')
fs.writeFileSync(out, text)
console.log(JSON.stringify({ out: path.relative(root, out), bytes: text.length, anon: L.anon.length, auth: L.auth.length, svc: L.svc.length, trig: L.trig.length }))
