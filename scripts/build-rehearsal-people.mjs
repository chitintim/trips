// Builds supabase/rehearsal/20261222140000_people_rehearsal.sql from the migration + supabase/rehearsal/rehearsal_people.template.sql (the migration is embedded VERBATIM, so the rehearsal can never drift).
//   node scripts/build-rehearsal-people.mjs
// It is a stand-alone builder so it does not touch scripts/build-rehearsal.mjs (a shared file); the one line that runs it from there is in the package report.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261222140000_people_waitlist_invites.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_people.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_people.template.sql lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel('supabase/rehearsal/20261222140000_people_rehearsal.sql'), text)
console.log(JSON.stringify({ out: 'supabase/rehearsal/20261222140000_people_rehearsal.sql', bytes: text.length }))
