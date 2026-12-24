/**
 * What a run leaves on disk, kept complete: a full run starts from empty folders; a partial one (a filter, one project) adds to what is there. The
 * index is made from one small file per screen and profile, which stay, so it lists every picture whichever run made it.
 */
import fs from 'node:fs'
import path from 'node:path'

export interface Entry {
  file: string
  kind: string
  profile: string
  colourScheme: string
  tripColours?: string
}

/** Options of `playwright test` that take a value, so the value is not mistaken for a file filter. */
const WITH_VALUE = new Set(['-c', '--config', '--output', '-j', '--workers', '--reporter', '--timeout', '--global-timeout', '--retries', '--repeat-each', '--max-failures', '--trace'])
const FILTERS = /^(-g|--grep|--grep-invert|--project|--shard|--last-failed|--only-changed|-x|--max-failures)(=|$)/

/** Does this command line run only part of the capture? `DESIGN_ADD=1` says so outright. */
export function isPartial(argv: string[], env: Record<string, string | undefined> = {}): boolean {
  if (env.DESIGN_ADD) return true
  const at = argv.indexOf('test')
  if (at < 0) return false
  const args = argv.slice(at + 1)
  for (let i = 0; i < args.length; i++) {
    if (FILTERS.test(args[i])) return true
    if (args[i].startsWith('-')) {
      if (WITH_VALUE.has(args[i])) i++
      continue
    }
    return true
  }
  return false
}

export function startFolders(out: string, partial: boolean) {
  const shots = path.join(out, 'shots')
  const rest = [path.join(out, 'measurements'), path.join(out, 'text')]
  if (!partial) {
    // The last run's pictures are kept to compare with, under a name that says they are not the app as it is now.
    if (fs.existsSync(shots) && fs.readdirSync(shots).some((f) => f.endsWith('.png'))) {
      const before = path.join(out, 'BEFORE-do-not-judge')
      fs.rmSync(before, { recursive: true, force: true })
      fs.renameSync(shots, before)
    }
    for (const dir of [shots, ...rest]) fs.rmSync(dir, { recursive: true, force: true })
  }
  fs.mkdirSync(path.join(shots, '.index'), { recursive: true })
  fs.mkdirSync(rest[1], { recursive: true })
  for (const folder of ['320', 'dark', 'desktop']) fs.mkdirSync(path.join(rest[0], folder), { recursive: true })
}

/** Before a screen is pictured again: what an earlier run made of it, so that no picture is left without an entry. */
export function forget(shots: string, base: string) {
  const part = path.join(shots, '.index', `${base}.json`)
  if (!fs.existsSync(part)) return
  for (const e of JSON.parse(fs.readFileSync(part, 'utf8')) as Entry[]) fs.rmSync(path.join(shots, e.file), { force: true })
  fs.rmSync(part)
}

export function readIndex(shots: string): Entry[] {
  const parts = path.join(shots, '.index')
  return fs
    .readdirSync(parts)
    .sort()
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(parts, f), 'utf8')) as Entry[])
    .sort((a, b) => a.file.localeCompare(b.file))
}

/** A picture with no entry, or an entry with no picture. */
export function folderProblems(shots: string, index: Entry[]): string[] {
  const listed = new Set(index.map((e) => e.file))
  const files = fs.readdirSync(shots).filter((f) => f.endsWith('.png'))
  const there = new Set(files)
  return [...files.filter((f) => !listed.has(f)).map((f) => `not in the index: ${f}`), ...[...listed].filter((f) => !there.has(f)).map((f) => `in the index but not in the folder: ${f}`)]
}

export interface Listed {
  nn: number
  screen: string
  state: string
  viewer: string
  desktop?: boolean
}
export const idOf = (s: Listed) => `${String(s.nn).padStart(2, '0')}-${s.screen}-${s.state}--${s.viewer}`

/** After a full run: every screen of the list has its pictures, and nothing else is there. */
export function listProblems(screens: Listed[], index: Entry[]): string[] {
  const have = new Set(index.filter((e) => e.kind === 'viewport' && !e.tripColours).map((e) => e.file.replace(/\.png$/, '')))
  const want = screens.flatMap((s) => ['iphone-light', 'iphone-dark', ...(s.desktop ? ['desktop-light'] : [])].map((p) => `${idOf(s)}--${p}`))
  const wanted = new Set(want)
  return [...want.filter((n) => !have.has(n)).map((n) => `no picture of: ${n}`), ...[...have].filter((n) => !wanted.has(n)).map((n) => `not in the list: ${n}`)]
}
