/**
 * What a run leaves on disk, kept complete: a full run starts from empty folders; a partial one (a filter, one project) adds to what is there. The
 * index is made from one small file per screen and profile, which stay, so it lists every picture whichever run made it.
 */
import { createHash } from 'node:crypto'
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

/**
 * Two screens whose pictures as they open (and `--at-` pictures) are the same, byte for byte: one of the two is not showing what it says, unless
 * one of them says it is the same as the other (`sameAs`).
 */
export function samePictures(screens: Listed[], index: Entry[], bytes: (file: string) => Buffer): string[] {
  const by = new Map<string, Map<string, string[]>>()
  for (const e of index) {
    if (e.tripColours || (e.kind !== 'viewport' && e.kind !== 'at') || e.profile === 'large') continue
    const id = e.file.split(`--${e.profile}-`)[0]
    const profile = `${e.profile}-${e.colourScheme}`
    const ids = by.get(profile) ?? new Map<string, string[]>()
    by.set(profile, ids)
    ids.set(id, [...(ids.get(id) ?? []), `${e.kind}:${createHash('sha256').update(bytes(e.file)).digest('hex')}`])
  }
  const of = new Map(screens.map((s) => [idOf(s), s]))
  const allowed = (a: string, b: string) => !!(of.get(a)?.sameAs?.includes(of.get(b)!.nn) || of.get(b)?.sameAs?.includes(of.get(a)!.nn))
  const found = new Set<string>()
  for (const ids of by.values()) {
    const seen = new Map<string, string[]>()
    for (const [id, hashes] of ids) {
      const key = hashes.sort().join(' ')
      for (const other of seen.get(key) ?? []) if (!allowed(id, other)) found.add(`the same pictures: ${other} and ${id}`)
      seen.set(key, [...(seen.get(key) ?? []), id])
    }
  }
  return [...found].sort()
}

/** A list for somebody who looks may name only pictures that are there. */
export function missingFromList(files: string[], folder: string): string[] {
  return files.filter((f) => !fs.existsSync(path.join(folder, f))).map((f) => `the list names a file that does not exist: ${f}`)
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
  sameAs?: readonly number[]
}
export const idOf = (s: Listed) => `${String(s.nn).padStart(2, '0')}-${s.screen}-${s.state}--${s.viewer}`

/** After a full run: every screen of the list has its pictures, and nothing else is there. */
export function listProblems(screens: Listed[], index: Entry[]): string[] {
  const have = new Set(index.filter((e) => e.kind === 'viewport' && !e.tripColours && e.profile !== 'large').map((e) => e.file.replace(/\.png$/, '')))
  const want = screens.flatMap((s) => ['iphone-light', 'iphone-dark', ...(s.desktop ? ['desktop-light'] : [])].map((p) => `${idOf(s)}--${p}`))
  const wanted = new Set(want)
  return [...want.filter((n) => !have.has(n)).map((n) => `no picture of: ${n}`), ...[...have].filter((n) => !wanted.has(n)).map((n) => `not in the list: ${n}`)]
}
