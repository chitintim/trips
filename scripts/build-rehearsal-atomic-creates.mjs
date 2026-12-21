// Builds supabase/rehearsal/20261222090000_atomic_creates_rehearsal.sql from the migration + supabase/rehearsal/rehearsal_atomic_creates.template.sql (the migration is embedded VERBATIM,
// so the rehearsal can never drift from it).   node scripts/build-rehearsal-atomic-creates.mjs
// W2-E kept this as its own file so that the shared scripts/build-rehearsal.mjs needs only ONE added line (see the W2-E report): a call to this script, next to the api-surface one.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261222090000_atomic_creates.sql'), 'utf8')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_atomic_creates.template.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
const bare = mig.replace(/\$\$[\s\S]*?\$\$/g, '')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(bare)) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('the template lacks @@MIGRATION@@')
const out = 'supabase/rehearsal/20261222090000_atomic_creates_rehearsal.sql'
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel(out), text)
console.log(JSON.stringify({ out, bytes: text.length }))
