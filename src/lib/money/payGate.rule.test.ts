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
import type { MayRecord, PayPermit } from './payGate'
import { PERMIT } from '../../test/payPermit'
import type { reminderMessage as Reminder } from '../../features/expenses/settle-up/messages'
import type { payOptions as Options } from '../../features/expenses/settle-up/pay/providers'
import type { payTitle as Title } from '../todos/copy'
import type { RecordPaymentInput } from '../queries/useRecordPayment'
import type { UpdateSettlementStatusVars } from '../queries/useSettlements'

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

/**
 * The second net. The first is the types: what writes a payment down, draws a pay link, lists a pay to-do or words an ask takes the gate's answer.
 * This one reads for what a screen or a message that asks for money has in it.
 */
const ASKS = new RegExp(
  [
    'Mark paid', 'Mark as paid', "I(&apos;|')ve paid this", 'Yes, mark as paid', '<PayOptions\\b', '<PayButton\\b', '<RecordSentButton\\b',
    'Send a reminder', 'reminderMessage\\(', 'whoPaysWhomMessage\\(', 'payDescription\\(', 'payTitle\\(', 'settleUpTitle\\(', 'settleUpInfoText\\(',
    "sheet: 'mark-paid'", 'Settle up first', 'Settle up while', 'You can pay now', 'recordButtonLabel\\(', "'Record payment'",
    'makePayItem\\(', '\\?open=settle', 'DEEP_LINKS\\.(settle|payment)\\(',
    // "send {name} your {amount}", "transfer ${amount} to ${name}": money asked for in words of a kind nobody has used here yet
    '\\b([Pp]ay|[Ss]end|[Tt]ransfer)\\b [^\'"`\\n<>;=()]{0,30}(\\$\\{|\\{[a-zA-Z])',
  ].join('|')
)
/** Going to the gate: calling it, or holding what it answered. */
const GATE = /\b(payGate|payGates|usePayGate|snapshotGate|gateOf|PayGate|PayPermit|MayRecord)\b|\.gate\b|\bgate\.kind\b/

const ALLOWED: Record<string, string> = {
  'src/features/expenses/money-space/myPayments.ts': 'words a list it is handed, with what each row waits for',
  'src/features/expenses/settle-up/recordPaymentLogic.ts': 'words of the "Record a payment" form, whose write takes the gate’s answer',
  'src/features/expenses/settle-up/view/FreezeStep.tsx': 'the organiser’s preview of the list about to be frozen: says nobody is to pay',
  'src/features/expenses/settle-up/whyThisPerson.ts': 'explains a list it is handed; asks nothing',
  'src/features/organizer/components/NudgeDraftSheet.tsx': 'opened from a to-do; the server refuses through the gate (nudge-draft/facts.ts)',
  'src/features/organizer/components/WaitingOnBoard.tsx': 'reminders asked through to-dos, which the engine lists only on the gate’s yes',
  'src/features/organizer/lib/reminderText.ts': 'words asked through to-dos, which the engine lists only on the gate’s yes',
  'src/features/people/components/PersonSheet.tsx': 'a reminder asked through to-dos, which the engine lists only on the gate’s yes',
  'src/features/people/components/SendTripLink.tsx': 'sends the trip’s link; no money',
  'src/features/today/components/RecentActivitySection.tsx': 'what happened; asks nothing',
  'src/features/today/components/YourCostCard.tsx': 'draws payLine, which takes the gate’s answer in the position',
  'src/pages/TripDetailLater.tsx': 'only the title shown while the "Mark as paid" sheet loads',
  'supabase/functions/_shared/paymentNoticeCore.ts': 'asks the person paid to confirm; asks nobody to pay',
  'supabase/functions/auto-chase/chaseEngine.ts': 'builds links; who is chased is runSettlements',
  'supabase/functions/trip-chat/handler.ts': 'a link in the assistant’s words; no ask of its own',
  'supabase/functions/trip-chat/prompt.ts': 'instructions to the model; the facts it is given are the tools’',
}

/** How many asking places each file has. A new one is a line to read and a number to change here. */
const PLACES: Record<string, number> = {
  'src/features/account/lib/accountApi.ts': 1,
  'src/features/chat/actions/recordPayment.ts': 1,
  'src/features/expenses/lib/askWords.ts': 4,
  'src/features/expenses/money-space/MoneyPositionHeader.tsx': 1,
  'src/features/expenses/money-space/moneyPositionView.ts': 1,
  'src/features/expenses/money-space/myPayments.ts': 1,
  'src/features/expenses/settle-up/MarkPaidSheet.tsx': 3,
  'src/features/expenses/settle-up/RecordPaymentSheet.tsx': 2,
  'src/features/expenses/settle-up/SettleUpTab.tsx': 3,
  'src/features/expenses/settle-up/messages.ts': 2,
  'src/features/expenses/settle-up/pay/PayOptions.tsx': 2,
  'src/features/expenses/settle-up/pay/PayReturnPrompt.tsx': 3,
  'src/features/expenses/settle-up/recordPaymentLogic.ts': 2,
  'src/features/expenses/settle-up/view/FreezeStep.tsx': 1,
  'src/features/expenses/settle-up/view/PaymentCard.tsx': 4,
  'src/features/expenses/settle-up/view/SuggestedRows.tsx': 3,
  'src/features/expenses/settle-up/whyThisPerson.ts': 1,
  'src/features/organizer/components/NudgeDraftSheet.tsx': 1,
  'src/features/organizer/components/WaitingOnBoard.tsx': 4,
  'src/features/organizer/lib/reminderText.ts': 1,
  'src/features/people/components/PersonSheet.tsx': 1,
  'src/features/people/components/SendTripLink.tsx': 1,
  'src/features/people/lib/removalReason.ts': 2,
  'src/features/today/components/RecentActivitySection.tsx': 1,
  'src/features/today/components/SettleStatusCard.tsx': 2,
  'src/features/today/components/YourCostCard.tsx': 1,
  'src/features/trip-lifecycle/lib/lifecycle.ts': 8,
  'src/lib/queries/useSettlements.ts': 1,
  'src/lib/todos/computeTodos.ts': 9,
  'src/lib/todos/copy.ts': 3,
  'src/pages/TripDetailLater.tsx': 1,
  'src/pages/tripDeepLinks.ts': 2,
  'supabase/functions/_shared/paymentNoticeCore.ts': 2,
  'supabase/functions/_shared/todos/computeTodos.ts': 9,
  'supabase/functions/_shared/todos/copy.ts': 3,
  'supabase/functions/auto-chase/chaseCopy.ts': 2,
  'supabase/functions/auto-chase/chaseEngine.ts': 1,
  'supabase/functions/auto-chase/collectChase.ts': 1,
  'supabase/functions/auto-chase/runSettlements.ts': 4,
  'supabase/functions/trip-chat/handler.ts': 1,
  'supabase/functions/trip-chat/prompt.ts': 1,
}

/** Who may import what writes a payment down for the person, or draws a way to pay. */
const IMPORTERS: Record<string, string[]> = {
  useRecordPayment: ['src/features/expenses/settle-up/RecordPaymentSheet.tsx', 'src/features/expenses/settle-up/pay/PayReturnPrompt.tsx'],
  recordPaymentAndNotify: ['src/features/chat/actions/deps.ts'],
  recordPayment: [],
  useUpdateSettlementStatus: ['src/features/expenses/money-space/PaymentToConfirmCard.tsx', 'src/features/expenses/settle-up/MarkPaidSheet.tsx', 'src/features/expenses/settle-up/SettleUpTab.tsx', 'src/features/expenses/settle-up/pay/PayReturnPrompt.tsx', 'src/features/expenses/settle-up/view/LookAlikeCard.tsx'],
  confirmReceivedPayment: ['src/features/chat/actions/deps.ts', 'src/features/expenses/settle-up/RecordPaymentSheet.tsx'],
  useSettleOnBehalf: ['src/features/expenses/settle-up/SettleUpTab.tsx'],
  setPaymentStatus: [],
  payOptions: ['src/features/expenses/settle-up/pay/PayOptions.tsx'],
  PayOptions: ['src/features/expenses/settle-up/RecordPaymentSheet.tsx', 'src/features/expenses/settle-up/SettleUpTab.tsx'],
}

export function importers(files: ReadonlyArray<{ file: string; text: string }>, name: string): string[] {
  const imported = new RegExp(`(^|\\n)import (?!type)[\\w\\s,*]*\\{[^}]*(?<![\\w.])(?<!type )${name}(?![\\w])[^}]*\\}[^;\\n]*from`)
  return files.filter((f) => imported.test(code(f.text))).map((f) => f.file).sort()
}

/** The gate's types, and what a cast or a silenced compiler around them looks like. */
const NAMES_THE_TYPES = /\b(PayPermit|NothingOwed|MayRecord|PayGate|payGate|usePayGate|snapshotGate)\b/
const FORGED = /\bas (PayPermit|NothingOwed|MayRecord|PayGate)\b|\b(permit|gate|may|ownAmount)\b[^\n]*\bas (unknown as|any|never)\b|\bas (unknown as|any|never)\b[^\n]*\b(permit|gate|ownAmount)\b|\b(permit|gate|may|ownAmount)\??: any\b/
const SILENCED = /@ts-(expect-error|ignore|nocheck)/

export function forged(files: ReadonlyArray<{ file: string; text: string }>): string[] {
  return files.flatMap(({ file, text }) => {
    if (HOMES.includes(file)) return []
    const out: string[] = []
    if (FORGED.test(code(text))) out.push(`${file}: makes the gate's answer itself`)
    // (the directive is a comment, so the text is read whole)
    if (NAMES_THE_TYPES.test(code(text)) && SILENCED.test(text)) out.push(`${file}: silences the compiler around the gate`)
    return out
  })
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

// the server's email words, typed: this file is in the app's type check, which does not follow a path into the server's files
declare const reminderMessage: typeof Reminder
declare const payOptions: typeof Options
declare const payTitle: typeof Title
declare const payDescription: (permit: PayPermit, trip: string, amount: number, currency: string) => string

describe('one gate on asking anybody to pay', () => {
  it('every surface goes through it', () => {
    expect(files.length).toBeGreaterThan(300)
    expect(faults(files)).toEqual([])
  })

  it('the list of exceptions names only files that need one', () => {
    const needs = files.filter((f) => ASKS.test(code(f.text)) && !GATE.test(code(f.text))).map((f) => f.file)
    expect(Object.keys(ALLOWED).filter((f) => !needs.includes(f))).toEqual([])
  })

  it('every asking place is counted', () => {
    const counted = Object.fromEntries(files.flatMap((f) => {
      const n = code(f.text).match(new RegExp(ASKS.source, 'g'))?.length ?? 0
      return n ? [[f.file, n]] : []
    }))
    expect(counted).toEqual(PLACES)
  })

  it.each(Object.keys(IMPORTERS))('only the listed files import %s', (name) => {
    expect(importers(files, name)).toEqual([...IMPORTERS[name]!].sort())
  })

  it('nobody makes the gate’s answer itself, or silences the compiler around it', () => {
    expect(forged(files)).toEqual([])
  })

  it.each([
    ['a cast to the yes', "import { payGate } from 'x'\nconst permit = { kind: 'pay', rows: [] } as PayPermit"],
    ['a cast through unknown', 'const permit = {} as unknown as Permit'],
    ['a silenced compiler', "// @ts-ignore\nrecord.mutate({ gate: undefined as PayGate | undefined })"],
    ['an untyped yes', 'function pay(permit: any) {}'],
  ])('goes red for %s', (_name, text) => {
    expect(forged([{ file: 'src/features/new/New.tsx', text }])).not.toEqual([])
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
    const written: PayPermit = { kind: 'pay', rows: [] }
    // @ts-expect-error nor "nothing is owed" (review 175: `ownAmount={{ kind: 'nothing' }}`)
    const nothing: PayOptionsProps = { ...rest, canPay: true, ownAmount: { kind: 'nothing' } }
    // @ts-expect-error nor the same to "Yes, mark as paid"
    const may: MayRecord = { kind: 'nothing' }
    const real: PayPermit = PERMIT
    // @ts-expect-error nor a copy of a real yes with other rows in it
    const copied: PayPermit = { ...real, rows: [] }
    expect([without, held, written, nothing, may, copied]).toHaveLength(6)
  })

  // (checked by tsc: each of these is a new ask written without the gate, and none of them compiles)
  it('a new pay button, pay link, pay to-do, reminder or payment record cannot be written without the gate’s answer', () => {
    const uncalled = (record: (a: RecordPaymentInput) => void, status: (v: UpdateSettlementStatusVars) => void) => {
      // @ts-expect-error a reminder to somebody
      reminderMessage({ name: '', amount: '', trip: '', link: '', hasDetails: true })
      // @ts-expect-error a pay link
      payOptions({}, 1, 'GBP', '')
      // @ts-expect-error a pay to-do's title
      payTitle('Sam', '£1.00')
      // @ts-expect-error an email that asks
      payDescription('Trip', 1, 'GBP')
      // @ts-expect-error writing down what I paid
      record({ toUserId: 'b', amountMajor: 1, clientId: 'c' })
      // @ts-expect-error marking a listed payment as paid
      status({ settlementId: 's', status: 'marked_paid' })
    }
    expect(uncalled).toBeTypeOf('function')
  })
})
