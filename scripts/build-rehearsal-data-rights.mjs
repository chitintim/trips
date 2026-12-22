// Builds supabase/rehearsal/20261223120000_data_rights_rehearsal.sql from the migration + its template (the migration is embedded VERBATIM).
//   node scripts/build-rehearsal-data-rights.mjs   (also run by scripts/build-rehearsal.mjs)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261223120000_data_rights.sql'), 'utf8')
if (mig.includes('$rh$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_data_rights.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_data_rights.template.sql lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel('supabase/rehearsal/20261223120000_data_rights_rehearsal.sql'), text)
console.log(JSON.stringify({ out: 'supabase/rehearsal/20261223120000_data_rights_rehearsal.sql', bytes: text.length }))
