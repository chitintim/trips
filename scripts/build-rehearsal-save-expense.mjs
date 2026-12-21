// Builds supabase/rehearsal/20261221120000_save_expense_rehearsal.sql from the migration + the template (the migration is embedded VERBATIM, so the rehearsal can never drift).
// Re-run after ANY edit of the migration or the template:  node scripts/build-rehearsal-save-expense.mjs
// (Same recipe as scripts/build-rehearsal.mjs; kept as its own file so the wave-1 packages do not edit one shared script.)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261221120000_save_expense.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_save_expense.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('the template lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
const out = 'supabase/rehearsal/20261221120000_save_expense_rehearsal.sql'
fs.writeFileSync(rel(out), text)
console.log(JSON.stringify({ out, bytes: text.length }))
