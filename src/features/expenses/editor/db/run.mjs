// The expense editor's own modules against the real database functions: node src/features/expenses/editor/db/run.mjs
// The database is built by the parts of the pglite phase-2 suite (read, never changed here); editorSaves.pglite.mjs runs after them, in the same module.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const suite = path.resolve(here, '../../../../../supabase/tests/pglite')
const parts = fs.readdirSync(path.join(suite, 'parts')).filter((f) => f.endsWith('.mjs')).sort().map((f) => [f, path.join(suite, 'parts', f)])
// Sorted by name with the suite's own parts, under the name it would have there, so it runs before the part that adds up and exits.
const all = [...parts, ['98zzz9_editor_saves.mjs', path.join(here, 'editorSaves.pglite.mjs')]].sort((a, b) => (a[0] < b[0] ? -1 : 1))
const text = all.map(([name, file]) => `// ===== ${name} =====\n` + fs.readFileSync(file, 'utf8')).join('\n')
// Written beside the suite's own generated file (git-ignored), where the parts' relative paths hold.
fs.mkdirSync(path.join(suite, '.generated'), { recursive: true })
const out = path.join(suite, '.generated', 'editor.mjs')
fs.writeFileSync(out, text)
console.log('\n=== editor saves ===')
process.exit(spawnSync(process.execPath, [out], { stdio: 'inherit', env: process.env }).status ?? 1)
