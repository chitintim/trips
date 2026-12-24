/** The journeys' table: the builds, the rows the tests leave behind, and the Markdown made of them after the run. */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export type Build = 'before' | 'now'
export const PORTS: Record<Build, number> = { before: Number(process.env.JOURNEYS_PORT_BEFORE ?? 4870), now: Number(process.env.JOURNEYS_PORT_NOW ?? 4872) }
export const BUILDS: Record<Build, string> = { before: `http://localhost:${PORTS.before}`, now: `http://localhost:${PORTS.now}` }
export const OUT = resolve(process.env.JOURNEYS_OUT ?? 'test-results/journeys')

export interface Side {
  taps: number
  screens: number
  fields: number
  scrolls: number
  path: string[]
  /** Why the job cannot be done in this build; the counts are then of what was tried. */
  impossible?: string
  note?: string
}
export interface Row {
  nn: number
  id: string
  job: string
  target: string
  extra: number
  before: Side
  now: Side
}

/** What one place on screen says, turned into one short answer. */
export interface Reading {
  answer: string
  says: 'owes' | 'owed' | 'square'
  amount: string
  person?: string
  /** The figure of the line between the two people, where the place has one. */
  pair?: string
  text: string
}
interface AnswerRow {
  case: string
  what: string
  who: string
  readings: Record<string, Reading>
  faults: string[]
}

function readRows<T>(dir: string): T[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .sort()
    .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as T)
}

function writeOneAnswer() {
  const rows = readRows<AnswerRow>(join(OUT, 'one-answer'))
  if (!rows.length) return
  const places = ['today', 'todayAfter', 'money', 'sum', 'settle', 'statement', 'reminder'] as const
  const cell = (r?: Reading) => (r ? `${r.answer}${r.pair ? ` (line: ${r.pair})` : ''}` : 'not read')
  const text = [
    '# One answer: every figure read',
    '',
    '"owes" and "owed" are from the person\'s own side. "line" is the figure of the line between Priya and Olivia. The reminder is the text the other one would send.',
    '',
    '| State | Person | Today, on the trip | Today, after | Money | How this adds up | Settle up | Statement | Reminder |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.case} | ${r.who} | ${places.map((p) => cell(r.readings[p])).join(' | ')} |`),
    '',
    '## States',
    '',
    ...[...new Map(rows.map((r) => [r.case, r.what]))].map(([id, what]) => `- ${id}: ${what}`),
    '',
    '## Disagreements',
    '',
    ...(rows.some((r) => r.faults.length) ? rows.flatMap((r) => r.faults.map((f) => `- ${r.case}, ${r.who}: ${f}`)) : ['None.']),
    '',
  ].join('\n')
  writeFileSync(join(OUT, 'one-answer.md'), text)
  console.log(`\n${text}`)
}

/** Before the run: rows of an earlier run are not this one's. */
export default async function setup() {
  for (const dir of ['rows', 'one-answer']) rmSync(join(OUT, dir), { recursive: true, force: true })
  return async () => {
    writeOneAnswer()
    const rows = readRows<Row>(join(OUT, 'rows'))
    if (!rows.length) return
    const cell = (s: Side) => (s.impossible ? 'not possible' : `${s.taps} / ${s.screens} / ${s.fields}${s.scrolls ? ` + ${s.scrolls} scroll` : ''}`)
    const notes = (r: Row) => [r.before.impossible && `before: ${r.before.impossible}`, r.before.note && `before: ${r.before.note}`, r.now.note && `now: ${r.now.note}`].filter(Boolean).join('; ')
    const table = [
      '# Journeys: taps / screens / typed fields',
      '',
      '| # | Job | Before | Now | Target (taps) | Notes |',
      '|---|---|---|---|---|---|',
      ...rows.map((r) => `| ${r.nn} | ${r.job} | ${cell(r.before)} | ${cell(r.now)} | ${r.target} | ${notes(r)} |`),
      '',
      '## What was done',
      '',
      ...rows.flatMap((r) => [`- ${r.nn} ${r.job}`, `  - before: ${r.before.path.join(' > ') || 'nothing to tap'}`, `  - now: ${r.now.path.join(' > ') || 'nothing to tap'}`]),
      '',
    ].join('\n')
    writeFileSync(join(OUT, 'journeys.md'), table)
    console.log(`\n${table.split('## What was done')[0]}`)
  }
}
