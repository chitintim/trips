#!/usr/bin/env node
// Writes a copy of a file (a rehearsal, a probe, a check) with the two made-up test trip ids replaced by the real ones, ready to run by hand.
// The real ids are never written in this public repository: they are read from the environment, and the filled-in copy is only ever written OUTSIDE every repository.
//
//   TEST_TRIP_ID=<planning test trip> FINISHED_TRIP_ID=<finished test trip> node scripts/with-test-trips.mjs supabase/rehearsal/<file>.sql
//       writes a new file in the system temp directory, readable by you only, and prints its path. Delete it when you have run it.
//   ... node scripts/with-test-trips.mjs <file> --out <path outside the repository>     the same, at a path you choose (a file that is already there is not overwritten)
//
// The filled-in text is never written to the terminal or a pipe: a shell redirect would put the ids wherever it points, the repository included.
// To paste it into the SQL editor: pbcopy < "$F"; rm -f "$F"
//
// To run it from the command line and leave nothing behind:
//   F=$(node scripts/with-test-trips.mjs <file>) && { <the command that takes --file "$F">; rm -f "$F"; }
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const PLACEHOLDERS = {
  TEST_TRIP_ID: '7e577e57-0000-4000-8000-000000000001', // planning; the owner only
  FINISHED_TRIP_ID: '7e577e57-0000-4000-8000-000000000002', // finished; the owner and one test participant
}

export function fill(text, env) {
  let out = text
  for (const [name, placeholder] of Object.entries(PLACEHOLDERS)) {
    if (!out.includes(placeholder)) continue
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env[name] ?? '')) throw new Error(`set ${name} to the id of that trip`)
    out = out.replaceAll(placeholder, env[name])
  }
  return out
}

const REPO = fileURLToPath(new URL('..', import.meta.url))

// Is this folder in the repository, or in any git checkout (the main one and every other worktree of this one count)? Folders are compared as the disk sees them,
// so another spelling of the same folder (capital letters, a link) does not get round it.
function insideARepository(folder) {
  const repo = fs.statSync(REPO)
  for (let dir = fs.realpathSync(folder); ; dir = path.dirname(dir)) {
    const here = fs.statSync(dir)
    if ((here.dev === repo.dev && here.ino === repo.ino) || fs.existsSync(path.join(dir, '.git'))) return true
    if (path.dirname(dir) === dir) return false
  }
}

const refusal = where => new Error(`not written: ${where} is inside a repository, and the filled-in ids must never be saved there. Give a path outside it, or none.`)

/** Writes `text` to a new file only its owner can read, outside every repository, and returns the path. `out`: the path wanted; without it, a new folder in `tmp`. */
export function writeOutside(text, out, tmp = os.tmpdir()) {
  let file
  if (out === undefined) {
    if (insideARepository(tmp)) throw refusal(tmp)
    file = path.join(fs.mkdtempSync(path.join(tmp, 'with-test-trips-')), 'filled.sql')
  } else {
    file = path.resolve(out)
    if (insideARepository(path.dirname(file))) throw refusal(file)
  }
  // 'wx': never over a file that is there, nor through a link that is there
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
  return file
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [input, option, out, ...rest] = process.argv.slice(2)
    if (!input || input.startsWith('--')) throw new Error('give the file to fill in')
    const usage = 'after the file give nothing, or --out <path>'
    if (option !== undefined && !(option === '--out' && out && rest.length === 0)) throw new Error(usage)
    const text = fill(fs.readFileSync(input, 'utf8'), process.env)
    console.log(writeOutside(text, out))
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
}
