/**
 * There is one gate on asking anybody to pay (`payGate`). Reviews kept finding one more surface that asked somebody who should not have been asked
 * (141, 143, 164, 171 M1, 172 M1), because each surface put the rule together for itself. This test goes red when a file
 *   1. reaches for one of the pieces the gate is made of,
 *   2. shows or sends something that asks for money, or says it was sent, without going to the gate, or
 *   3. draws such a button as a plain button, which needs no answer from the gate.
 * A file that only holds the words, or is handed the gate's answer as data, is listed below with why.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PayOptionsProps } from '../../features/expenses/settle-up/pay/PayOptions'
import type { PayPermit } from './payGate'

const root = path.resolve(__dirname, '../../..')
const sources = (dir: string) =>
  (readdirSync(path.join(root, dir), { recursive: true }) as string[])
    .map((f) => `${dir}/${f.split(path.sep).join('/')}`)
    .filter((f) => /\.tsx?$/.test(f) && !/\.(test|testkit)\.tsx?$|^src\/test\/|\/testing\.ts$/.test(f))

/** The code without its comments: a rule written about in a comment is not a use of it. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1')

/** The pieces the gate is made of, and where each may be named: the rule's own home and the gate. */
const PIECES = /\b(heldPayers|holdingGroup|payOnHold)\b/
const HOMES = ['position.ts', 'payGate.ts'].flatMap((f) => [`src/lib/money/${f}`, `supabase/functions/_shared/money/${f}`])

/** What a screen or a message that asks for money has in it. */
const ASKS = new RegExp(
  [
    'Mark paid', 'Mark as paid', "I(&apos;|')ve paid this", 'Yes, mark as paid', '<PayOptions\\b', '<PayButton\\b', '<RecordSentButton\\b',
    'Send a reminder', 'reminderMessage\\(', 'whoPaysWhomMessage\\(', 'payDescription\\(', 'payTitle\\(', 'settleUpTitle\\(', 'settleUpInfoText\\(',
    "sheet: 'mark-paid'", 'Settle up first', 'Settle up while', 'You can pay now', 'recordButtonLabel\\(', "'Record payment'",
  ].join('|')
)
/** Going to the gate: calling it, or holding what it answered. */
const GATE = /\b(payGate|payGates|usePayGate|snapshotGate|gateOf|PayGate|PayPermit|MayRecord)\b|\.gate\b|\bgate\.kind\b/

const WORDS = 'holds the words; whoever says them decides'
const ALLOWED: Record<string, string> = {
  'src/lib/todos/copy.ts': WORDS,
  'supabase/functions/_shared/todos/copy.ts': WORDS,
  'src/features/expenses/settle-up/messages.ts': WORDS,
  'supabase/functions/auto-chase/chaseCopy.ts': WORDS,
  'src/pages/TripDetailLater.tsx': 'only the title shown while the "Mark as paid" sheet loads',
  'src/features/organizer/lib/reminderText.ts': 'words about to-dos, which the engine lists only on the gate’s yes',
  'src/features/organizer/components/NudgeDraftSheet.tsx': 'opened from a to-do; the server refuses through the gate (nudge-draft/facts.ts)',
  'src/features/organizer/components/WaitingOnBoard.tsx': 'offers reminders about to-dos, which the engine lists only on the gate’s yes',
  'src/features/trip-lifecycle/lib/lifecycle.ts': 'is handed the gate’s answer on each row (people/lib/settleRows) and the held ids',
  'src/features/people/lib/removalReason.ts': 'is handed the gate’s answer (removalGuard, and the row’s onHold)',
  'src/features/people/components/PersonSheet.tsx': 'offers a reminder about their to-dos, which the engine lists only on the gate’s yes',
  'src/features/expenses/settle-up/recordPaymentLogic.ts': 'words of the "Record a payment" form, which asks the gate',
  'src/features/today/lib/costSoFar.ts': 'words Today’s row: is handed the gate’s answer in the position (useMoneyPosition)',
  'src/features/account/lib/accountApi.ts': 'the database’s own refusal to delete an account: no trip money is read here',
}

export function faults(files: ReadonlyArray<{ file: string; text: string }>): string[] {
  return files.flatMap(({ file, text }) => {
    const src = code(text)
    const out: string[] = []
    if (PIECES.test(src) && !HOMES.includes(file)) out.push(`${file}: uses a piece of the gate`)
    if (ASKS.test(src) && !GATE.test(src) && !ALLOWED[file]) out.push(`${file}: asks for money without the gate`)
    if (/<Button\b(?:(?!<\/Button>)[\s\S])*?>\s*(Mark paid|I&apos;ve paid this|Yes, mark as paid)/.test(src)) out.push(`${file}: a pay button that needs no answer from the gate`)
    return out
  })
}

const files = [...sources('src'), ...sources('supabase/functions')].map((file) => ({ file, text: readFileSync(path.join(root, file), 'utf8') }))

describe('one gate on asking anybody to pay', () => {
  it('every surface goes through it', () => {
    expect(files.length).toBeGreaterThan(300)
    expect(faults(files)).toEqual([])
  })

  it('the list of exceptions names only files that need one', () => {
    const needs = files.filter((f) => ASKS.test(code(f.text)) && !GATE.test(code(f.text))).map((f) => f.file)
    expect(Object.keys(ALLOWED).filter((f) => !needs.includes(f))).toEqual([])
  })

  it.each([
    ['a screen that works the rule out for itself', "import { heldPayers } from '../../lib/money/position'", 'uses a piece of the gate'],
    ['a to-do that only asks who is held', "const ask = !holdingGroup(input, me); out.push({ title: payTitle(name, sum) })", 'uses a piece of the gate'],
    ['a button that asks for money', 'export const Ask = () => <Row title="Send a reminder" />', 'asks for money without the gate'],
    ['an email that asks for money', 'const item = makeItem(payDescription(trip, 1, "GBP"))', 'asks for money without the gate'],
    ['a plain button', 'const g = payGate(input, me)\n<Button write onClick={go}>\n  Mark paid\n</Button>', 'a pay button that needs no answer from the gate'],
  ])('goes red for %s', (_name, text, fault) => {
    expect(faults([{ file: 'src/features/new/New.tsx', text }])).toContain(`src/features/new/New.tsx: ${fault}`)
  })

  it('a pay button cannot be built without the gate’s yes (checked by tsc)', () => {
    const rest = { payee: undefined as never, payeeName: '', amountMinor: 1, currency: 'GBP', tripName: '', onStart: () => {} }
    // @ts-expect-error pay buttons need a `pay` answer
    const without: PayOptionsProps = { ...rest, canPay: true }
    // @ts-expect-error the answer of somebody held is not one
    const held: PayOptionsProps = { ...rest, canPay: true, ownAmount: { kind: 'held' } }
    // @ts-expect-error nor can a yes be written out by hand
    const forged: PayPermit = { kind: 'pay', rows: [] }
    expect([without, held, forged]).toHaveLength(3)
  })
})
