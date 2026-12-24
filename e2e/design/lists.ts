/**
 * What the people who look are given, made from the index of a full run: pictures under names that say nothing of the state, lists of at most 60
 * screens, the questions with their pictures, and (kept apart) which picture answers which question.
 *
 * A screen is listed when it is new or when the words on it differ from the run in DESIGN_PREVIOUS; with no previous run, every screen is listed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { idOf, missingFromList, type Entry, type Listed } from './folder'
import { QUESTIONS } from './questions'

export interface ListedScreen extends Listed {
  url: string
  shows?: ReadonlyArray<string | RegExp>
}
type Pictured = Entry & { screen: string; state: string; viewer: string; steps?: string[] }

const PER_LIST = 60
const WHO: Record<string, string> = {
  organiser: 'Olivia, who organises the trip',
  participant: 'Priya, a member of the trip',
  newcomer: 'Nora, who has not replied yet',
  emptyuser: 'somebody with no trips yet',
  anonymous: 'somebody who is not signed in',
  marcus: 'Marcus, the second organiser',
  alex: 'Alexander, a member of the trip',
  jun: 'Jun, a member of the trip',
  tom: 'Tom, a member',
  hannah: 'Hannah, a member',
  diego: 'Diego, a member',
}

const place = (url: string) => {
  const p = url.split(/[?#]/)[0]
  const tab = /\/(plan|money|people)$/.exec(p)?.[1]
  if (p === '/') return 'Your trips'
  if (tab) return `the trip's ${tab[0].toUpperCase()}${tab.slice(1)} tab`
  if (/^\/[0-9a-f-]{36}$/.test(p)) return 'a trip'
  return 'a page from a link'
}

/** "What they just did", from the steps of the run, without addresses or the names of states. */
function did(steps: string[] | undefined, url: string): string {
  const said = (steps ?? [])
    .filter((s) => !/^signed (in|out)/.test(s) && !/^the backend/.test(s))
    .map((s) => (s.startsWith('open /') ? `opened ${place(url)}` : s.replace(/\/\^?|\$?\/i?(?=\s|$)/g, '')))
  return said.length ? said.join(', then ') : `opened ${place(url)}`
}

const textOf = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(2).join('\n').replace(/localhost:\d+/g, '').trim() : null)

export function writeLists(out: string, screens: ListedScreen[], index: Entry[], previous: string | undefined) {
  const shots = path.join(out, 'shots')
  const look = path.join(out, 'look')
  const review = path.join(out, 'review')
  const pictures = path.join(look, 'pictures')
  fs.rmSync(look, { recursive: true, force: true })
  fs.mkdirSync(pictures, { recursive: true })
  fs.mkdirSync(review, { recursive: true })

  const byBase = new Map<string, Pictured[]>()
  for (const e of index as Pictured[]) {
    const base = e.file.split(/--(iphone|desktop|large)-/)[0]
    if (!e.tripColours) byBase.set(base, [...(byBase.get(base) ?? []), e])
  }
  const of = (screen: ListedScreen, profile: string, scheme: string) => (byBase.get(idOf(screen)) ?? []).filter((e) => e.profile === profile && e.colourScheme === scheme)

  // Neutral names: a number that says only which entry it is.
  let serial = 0
  const given = new Map<string, string>()
  const give = (file: string) => {
    const known = given.get(file)
    if (known) return known
    const name = `p${String(++serial).padStart(4, '0')}.png`
    fs.copyFileSync(path.join(shots, file), path.join(pictures, name))
    given.set(file, name)
    return name
  }
  /** The first picture, then what is further down; never an `--end` alone. */
  const set = (screen: ListedScreen, profile: string, scheme: string) => {
    const all = of(screen, profile, scheme)
    const first = all.find((e) => e.kind === 'viewport')
    if (!first) return []
    const bytes = (e: Entry) => fs.readFileSync(path.join(shots, e.file))
    const full = all.find((e) => e.kind === 'full')
    const further = all.find((e) => e.kind === 'at') ?? all.find((e) => e.kind === 'end') ?? all.find((e) => e.kind === 'scroll300') ?? (full && !bytes(full).equals(bytes(first)) ? full : undefined)
    return [first, ...(further ? [further] : [])]
  }

  const changed = screens.filter((s) => {
    if (!previous) return true
    const now = textOf(path.join(out, 'text', `${idOf(s)}.txt`))
    return now === null || now !== textOf(path.join(previous, `${idOf(s)}.txt`))
  })
  const named: string[] = []
  const lists: string[] = []
  for (let n = 0; n * PER_LIST < changed.length; n++) {
    const lines = [`# Pictures, list ${n + 1}`, '', `Folder: \`${pictures}/\``, '', 'The people and amounts are test data. Open the first picture of each entry before any other.', '']
    for (const [i, screen] of changed.slice(n * PER_LIST, (n + 1) * PER_LIST).entries()) {
      const shown = set(screen, 'iphone', 'light')
      if (!shown.length) continue
      const names = shown.map((e) => give(e.file))
      named.push(...names)
      lines.push(`## Entry ${n * PER_LIST + i + 1}`, `- Who is looking: ${WHO[screen.viewer] ?? screen.viewer}`, `- What they just did: ${did(shown[0].steps, screen.url)}`, `- Picture: ${names[0]}${names[1] ? `\n- The same screen, further down: ${names[1]}` : ''}`, '')
    }
    const file = path.join(look, `list-${n + 1}.md`)
    fs.writeFileSync(file, lines.join('\n'))
    lists.push(file)
  }

  const asked = ['# Questions', '', `Folder: \`${pictures}/\``, '', 'Answer from the pictures only. The people and amounts are test data. Say how sure you are, 1 to 5, and which picture.', '']
  const answersIn = ['# Which picture answers which question (not for the people who look: it says what the words should be)', '']
  const missing: string[] = []
  for (const q of QUESTIONS) {
    const rows: string[] = []
    const names: string[] = []
    for (const { id, profile = 'iphone', scheme = 'light' } of q.from) {
      const screen = screens.find((s) => idOf(s).replace(/^\d+-/, '') === id)
      const shown = screen ? set(screen, profile, scheme) : []
      if (!screen || !shown.length) {
        missing.push(`question ${q.n}: no picture of ${id} (${profile}, ${scheme})`)
        continue
      }
      for (const e of shown) {
        const name = give(e.file)
        named.push(name)
        names.push(name)
        rows.push(`- ${path.join(pictures, name)} · from ${e.file} · screen ${screen.nn} ${screen.screen} ${screen.state} · ${profile === 'large' ? '320x568, text 200%' : profile === 'desktop' ? '1280x800' : '390x844'} · ${scheme} · should read: ${(screen.shows ?? []).map(String).join(' | ') || '(see the text file)'} · text: ${path.join(out, 'text', `${idOf(screen)}.txt`)}`)
      }
    }
    asked.push(`${q.n}. ${q.q}`, `   Pictures: ${names.join(', ')}`, '')
    answersIn.push(`## ${q.n}. ${q.q}`, ...rows, '')
  }
  fs.writeFileSync(path.join(look, 'questions.md'), asked.join('\n'))
  fs.writeFileSync(path.join(review, 'question-index.md'), answersIn.join('\n'))

  const combined = screens.map((s) => ({ s, t: textOf(path.join(out, 'text', `${idOf(s)}.txt`)) }))
  fs.writeFileSync(path.join(review, 'all-text.txt'), combined.map(({ s, t }) => `===== ${idOf(s)} =====\n${t ?? '(no text: the page was still loading)'}\n`).join('\n'))
  fs.writeFileSync(path.join(review, 'changed.txt'), `${changed.length} of ${screens.length} screens are new or say something else than in ${previous ?? 'no previous run'}.\n${changed.map(idOf).join('\n')}\n`)

  return [...missing, ...missingFromList(named, pictures)]
}
