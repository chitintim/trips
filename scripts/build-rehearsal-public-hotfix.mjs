// Builds supabase/rehearsal/20261223148000_public_trips_and_code_lock_hotfix_rehearsal.sql from the migration + rehearsal_public_hotfix.template.sql (the migration is embedded VERBATIM).
// Stand-alone; re-run after ANY edit of the migration or the template:  node scripts/build-rehearsal-public-hotfix.mjs   (re-running writes the same bytes)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)

const mig = fs.readFileSync(rel('supabase/migrations/20261223148000_public_trips_and_code_lock_hotfix.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_public_hotfix.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('the template lacks @@MIGRATION@@')
const out = 'supabase/rehearsal/20261223148000_public_trips_and_code_lock_hotfix_rehearsal.sql'
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel(out), text)
console.log(JSON.stringify({ out, bytes: text.length }))
