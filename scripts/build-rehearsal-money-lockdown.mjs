// Builds the two rollback-only rehearsals of the money lockdown from the migrations + rehearsal_money_lockdown.template.sql (embedded VERBATIM):
//   20261223150000_money_rpcs_rehearsal.sql       part A alone (run before part A is applied)
//   20261223160000_money_lockdown_rehearsal.sql   part A then part B (run before part B is applied; part A is re-runnable)
// Stand-alone; re-run after ANY edit of the migrations or the template:  node scripts/build-rehearsal-money-lockdown.mjs   (re-running writes the same bytes)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)

// copied from scripts/build-rehearsal.mjs
function guardMigration(mig) {
  if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
  if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, '').replace(/\$(\w+)\$[\s\S]*?\$\1\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
}

const a = fs.readFileSync(rel('supabase/migrations/20261223150000_money_rpcs.sql'), 'utf8')
const b = fs.readFileSync(rel('supabase/migrations/20261223160000_money_lockdown.sql'), 'utf8')
guardMigration(a); guardMigration(b)
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_money_lockdown.template.sql'), 'utf8')
for (const tag of ['@@MIGRATION_A@@', '@@MIGRATION_B@@', '@@MIN_STEPS@@']) if (!tpl.includes(tag)) throw new Error('rehearsal_money_lockdown.template.sql lacks ' + tag)
for (const [out, second, minSteps] of [['20261223150000_money_rpcs_rehearsal.sql', '-- (not part of this rehearsal)', 56], ['20261223160000_money_lockdown_rehearsal.sql', b.trimEnd(), 106]]) {
  const text = tpl.replace('@@MIGRATION_A@@', () => a.trimEnd()).replace('@@MIGRATION_B@@', () => second).replace('@@MIN_STEPS@@', String(minSteps))
  fs.writeFileSync(rel('supabase/rehearsal/' + out), text)
  console.log(JSON.stringify({ out: 'supabase/rehearsal/' + out, bytes: text.length }))
}
