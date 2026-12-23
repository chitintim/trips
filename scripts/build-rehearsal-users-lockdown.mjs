// Builds supabase/rehearsal/20261224190000_last_step_users_column_lockdown_rehearsal.sql from the migration + rehearsal_users_lockdown.template.sql (the migration is embedded VERBATIM).
// Stand-alone; re-run after ANY edit of the migration or the template:  node scripts/build-rehearsal-users-lockdown.mjs   (re-running writes the same bytes)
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

const mig = fs.readFileSync(rel('supabase/migrations/20261224190000_last_step_users_column_lockdown.sql'), 'utf8')
guardMigration(mig)
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_users_lockdown.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_users_lockdown.template.sql lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel('supabase/rehearsal/20261224190000_last_step_users_column_lockdown_rehearsal.sql'), text)
console.log(JSON.stringify({ out: 'supabase/rehearsal/20261224190000_last_step_users_column_lockdown_rehearsal.sql', bytes: text.length }))
