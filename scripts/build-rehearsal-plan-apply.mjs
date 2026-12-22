// Builds the rollback-only rehearsal of 20261222120000_plan_apply.sql (W3-B) from the migration + its template. The migration is embedded VERBATIM.
// Run: node scripts/build-rehearsal-plan-apply.mjs   (scripts/build-rehearsal.mjs may call it, as it does for the api surface)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261222120000_plan_apply.sql'), 'utf8')
// the rehearsal owns the transaction, and uses these dollar-quote tags itself
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_plan_apply.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_plan_apply.template.sql lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel('supabase/rehearsal/20261222120000_plan_apply_rehearsal.sql'), text)
console.log(JSON.stringify({ out: 'supabase/rehearsal/20261222120000_plan_apply_rehearsal.sql', bytes: text.length }))
