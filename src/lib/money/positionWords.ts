/**
 * The words about where a person stands (review 141 sections 1 and 2): headline, why, what next, the receiver's card and "How this adds up".
 * The ONE home of those strings: the app and the assistant both call it. It works out no position (lib/money/position does); it only words the
 * figures it is given. Pure; amounts in minor units. A twin of this file lives in supabase/functions/_shared/money/.
 */
import { countWord } from '../todos/copy'
import type { Hold } from './payGateTypes'
import { formatMoneyExact } from './format'
import { fromMinorUnits } from './minorUnits'

export interface Waiting {
  direction: 'sent' | 'received'
  personId: string
  name: string
  minor: number
  disputed: boolean
}

export interface LookAlike {
  direction: 'sent' | 'received'
  name: string
  minor: number
  count: number
  /** How many of them are counted (`countedOfGroup`); one when not said. */
  counted?: number
}

export interface PositionWordsInput {
  currency: string
  /** Without the waiting payments; below 0 = you owe. */
  ledgerMinor: number
  /** With them: the figure. */
  positionMinor: number
  /** The waiting payments that are counted in the figure. */
  waiting: Waiting[]
  lookAlikes: LookAlike[]
  /**
   * The reader owes only because of money not yet confirmed (`heldPayers`). Nothing is asked of them: they are told who says they sent it,
   * never that they owe, and never that they are square.
   */
  held?: boolean
}

/** Why nothing is asked of a held person; the second once they have answered that none of it arrived. */
export const HELD_CONFIRM = "Nothing to pay back until you've confirmed it."
export const HELD_DISPUTED = "Nothing to pay back while you're saying it hasn't arrived."
/** The same two where no sentence before them has named the money, so that "it" would point at nothing (wording review 164, S3). */
export const HELD_CONFIRM_ALONE = "Nothing to pay back until you've confirmed the money sent to you."
export const HELD_DISPUTED_ALONE = "Nothing to pay back while you're saying money sent to you hasn't arrived."
/** `HELD_CONFIRM` / `HELD_DISPUTED` after a sentence naming the money, for however many payments it named. */
export const heldWhy = (payments: number, disputed: boolean): string =>
  payments < 2 ? (disputed ? HELD_DISPUTED : HELD_CONFIRM) : disputed ? "Nothing to pay back while you're saying they haven't arrived." : "Nothing to pay back until you've confirmed them."
/** The result line of a held person's sum, and the row of their statement, where anybody else reads "You owe". */
export const HELD_RESULT = 'Would go back'

const print = (minor: number, currency: string) => formatMoneyExact(fromMinorUnits(Math.abs(minor), currency), currency)

/** "A", "A and B", "A, B and C". */
function andList(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * What a person on hold reads, the same words on every screen and message: whose payments are being looked at, who sorts that out, and what there is
 * to do meanwhile. `payer`: whose payment to make is waiting. `viewer`: who is reading. `name`: how the reader calls somebody else.
 */
export function holdWords(h: Hold, payer: string, viewer: string | null | undefined, name: (id: string) => string): string {
  const many = `${countWord(h.count)} ${print(h.minor, h.currency)} payments`
  const to = h.to === viewer ? 'you' : name(h.to)
  const whose = h.from === viewer ? `Your ${many} to ${to} look the same` : `${name(h.from)}'s ${many} to ${to} look the same`
  // once "it hasn't arrived" has been said, the answer is given: it is for the sender to take it back or ask again
  const sorter = h.disputed ? h.from : h.to
  const asked = h.to === viewer && !h.disputed
  // said to somebody else about this person's payment: nothing is asked of the reader
  if (payer !== viewer) {
    const next = asked ? 'Say how many arrived first.' : sorter === viewer ? 'That is yours to sort out.' : `${name(sorter)} sorts that out${h.disputed ? ' now' : ''}.`
    return `${whose}, so this one waits. ${next}`
  }
  if (asked) return `${whose}, so hold off paying until you've said how many arrived.`
  if (h.to === viewer) return `You've said a payment from ${name(h.from)} hasn't arrived, so hold off paying. ${name(h.from)} takes it back or asks you to check again, and there's nothing for you to do until then.`
  if (h.disputed && h.from === viewer) return `${name(h.to)} says one of your ${many} hasn't arrived, so hold off paying. Take that one back in Settle up, or ask them to check again.`
  return `${whose}, so hold off paying. ${name(sorter)} sorts that out, and there's nothing for you to do until then.`
}

/** The people in a list of payments, each once. */
function peopleOf(list: ReadonlyArray<Pick<Waiting, 'personId' | 'name'>>): { names: string; several: boolean } {
  const byId = new Map(list.map((p) => [p.personId, p.name]))
  return { names: andList([...byId.values()]), several: byId.size > 1 }
}

const sumOf = (list: ReadonlyArray<Pick<Waiting, 'minor'>>) => list.reduce((s, p) => s + p.minor, 0)

/** "only one is counted", "only two are counted". */
const onlyCounted = (n = 1) => (n === 1 ? 'only one is counted' : `only ${countWord(n)} are counted`)

/** M42. */
export function lookAlikeSentence(l: LookAlike, currency: string): string {
  const many = l.count === 2 ? 'Two' : String(l.count)
  return `${many} payments of ${print(l.minor, currency)} ${l.direction === 'sent' ? 'to' : 'from'} ${l.name} look the same, so ${onlyCounted(l.counted)} until that's sorted out.`
}

/** "Ben says they sent you £40.00"; `to` names a held person on somebody else's screen. */
export function saysTheySent(received: ReadonlyArray<Pick<Waiting, 'personId' | 'name' | 'minor'>>, currency: string, to = 'you'): string {
  const { names, several } = peopleOf(received)
  return `${names} ${several ? 'say' : 'says'} they sent ${to} ${print(sumOf(received), currency)}`
}

/**
 * For somebody who owes, not held, with money coming in that they have not confirmed: the figure counts it, and they are told before they pay
 * (wording review 164, M6). `to` names them on somebody else's screen.
 */
export function countingSentence(received: ReadonlyArray<Pick<Waiting, 'personId' | 'name' | 'minor'>>, currency: string, to = 'you'): string {
  const { names, several } = peopleOf(received)
  const clause = `Counting the ${print(sumOf(received), currency)} ${names} ${several ? 'say' : 'says'} they sent ${to}.`
  return to === 'you' ? `${clause} Check that in Money before you pay.` : clause
}

/**
 * Beside an amount on the frozen list, for money that came after the list was made (`receivedUnlisted`): the listed amount stands as listed, so it
 * is never said to count this. Said once to each person, never once for each listed payment (review 166 M1).
 */
export function notListedSentence(received: ReadonlyArray<Pick<Waiting, 'personId' | 'name' | 'minor'>>, currency: string, youPay = false): string {
  const said = saysTheySent(received, currency)
  // somebody with a listed amount to pay is told what to do with both (triage A4)
  if (youPay) return `${said}. Pay what's listed as it is; the ${print(sumOf(received), currency)} is separate and waits for you to confirm it.`
  return `${said}. That isn't in the list of payments.`
}

/** `countingSentence` run on after a headline: "You owe £140.00, counting …". */
export const withCounting = (headline: string, sentence: string) => `${headline}, c${sentence.slice(1)}`

/** Money sent past a debt, about somebody else. */
export const sentTooMuch = (who: string, minor: number, currency: string) => `${who} has sent ${print(minor, currency)} more than they owe`

/** When money sent past a debt comes back. */
export function owedBackOnce(sent: ReadonlyArray<Pick<Waiting, 'personId' | 'name'>>): string {
  const { names, several } = peopleOf(sent)
  return `It's owed back to you once ${names} ${several ? 'confirm they' : 'confirms it'} arrived.`
}

/** One person's line between the reader and somebody else. A held reader is not told they owe it. */
export const pairAmount = (theyOweMe: boolean, amount: string, held: boolean) => (theyOweMe ? `owes you ${amount}` : held ? `${amount} would go back` : `you owe ${amount}`)

function headlineOf(i: PositionWordsInput, sent: Waiting[], received: Waiting[]): string {
  const money = (m: number) => print(m, i.currency)
  if (i.held && received.length > 0) return saysTheySent(received, i.currency)
  if (i.positionMinor < 0) return `You owe ${money(i.positionMinor)}`
  if (i.positionMinor > 0) {
    return sent.length > 0 && i.ledgerMinor <= 0 ? `You've sent ${money(i.positionMinor)} more than you owe` : `You're owed ${money(i.positionMinor)}`
  }
  if (sent.length > 0) {
    const { names, several } = peopleOf(sent)
    if (received.length === 0 && sent.every((p) => p.disputed)) return `${money(sumOf(sent))} sent, and ${names} ${several ? 'say' : 'says'} it hasn't arrived`
    return `${money(sumOf(sent))} sent to ${names}, not confirmed yet`
  }
  if (received.length > 0) return saysTheySent(received, i.currency)
  return 'All square'
}

type Why = { why: string; next: string | null }

/** Exactly one payment waiting, sent by the reader (M2, M3, M5, M7, M9, M13, M16, M17). */
function oneSent(p: Waiting, ledger: number, currency: string): Why {
  const money = (m: number) => print(m, currency)
  const { name } = p
  const paid = money(p.minor)
  const takeBack = (result: string) => `If you didn't send it, take it back in Settle up and ${result}.`
  const notArrived = p.disputed ? ` ${name} says it hasn't arrived.` : ''
  if (ledger > 0) {
    return p.disputed
      ? { why: `That's the ${money(ledger)} you were owed, plus ${paid} you sent ${name}.${notArrived}`, next: `It still counts for now. ${takeBack(`you're owed ${money(ledger)}`)}` }
      : { why: `That's the ${money(ledger)} you were owed, plus ${paid} you sent ${name}, which they'd be paying back.`, next: `${name} hasn't confirmed the ${paid} yet. ${takeBack(`you're owed ${money(ledger)}`)}` }
  }
  const debt = -ledger
  const after = p.minor - debt // what goes beyond the debt
  const why =
    debt === 0
      ? `You didn't owe anything and sent ${name} ${paid}.`
      : after > 0
        ? `You owed ${money(debt)} and sent ${name} ${paid}.`
        : after === 0
          ? "That's everything you owed."
          : `That's the ${money(debt)} you owed, less ${paid} you sent ${name}.`
  if (p.disputed) {
    const next =
      debt === 0
        ? 'It still counts for now.'
        : after < 0
          ? `It still counts for now, so nobody asks you for it twice. ${takeBack(`you owe ${money(debt)}`)}`
          : `It still counts for now. ${takeBack(`you owe ${money(debt)}`)}`
    // paid in full, the headline has said it hasn't arrived (M17)
    return { why: after === 0 ? why : `${why}${notArrived}`, next }
  }
  if (debt === 0) return { why, next: `It's owed back to you once ${name} confirms it arrived.` }
  if (after > 0) return { why, next: `The ${money(after)} is owed back to you once ${name} confirms the payment arrived.` }
  if (after === 0) return { why, next: null }
  return { why, next: `${name} hasn't confirmed the ${paid} yet. ${money(-after)} is what's left once they do.` }
}

/** Exactly one payment waiting, sent to the reader (M1, M4, M6, M8, M10, M14, M15). What to do about it is on the card. */
function oneReceived(p: Waiting, ledger: number, currency: string): Why {
  const money = (m: number) => print(m, currency)
  const { name } = p
  const paid = money(p.minor)
  if (ledger < 0) {
    return p.disputed
      ? { why: `That's the ${money(ledger)} you owed, plus ${paid} you said hasn't arrived.`, next: `Leave the ${paid} until ${name} answers. If they take it back, you owe ${money(ledger)}.` }
      : { why: `That's the ${money(ledger)} you owed, plus ${paid} ${name} says they sent you, which you'd be paying back.`, next: null }
  }
  const answers = p.disputed ? `It still counts until ${name} answers.${ledger > 0 ? ` If they take it back, you're owed ${money(ledger)}.` : ''}` : null
  if (ledger === 0) return { why: `You were all square and ${name} says they sent you ${paid}, so that would go back.`, next: answers }
  if (p.minor > ledger) return { why: `You were owed ${money(ledger)} and ${name} says they sent you ${paid}, so ${money(p.minor - ledger)} would go back.`, next: answers }
  if (p.minor === ledger) return { why: "That's everything you were owed.", next: answers }
  return {
    why: `That's the ${money(ledger)} you were owed, less ${paid} ${p.disputed ? "you said hasn't arrived" : `${name} says they sent you`}.`,
    next: answers,
  }
}

/** M18, and the two cases where several people send past the debt (M7, M8). */
function several(i: PositionWordsInput, sent: Waiting[], received: Waiting[]): Why {
  const money = (m: number) => print(m, i.currency)
  const { ledgerMinor: ledger, positionMinor: position } = i
  if (received.length === 0 && ledger < 0 && position > 0 && peopleOf(sent).several) {
    return { why: `You owed ${money(ledger)} and sent ${peopleOf(sent).names} ${money(sumOf(sent))}.`, next: `The ${money(position)} is owed back to you once they confirm the payments arrived.` }
  }
  if (sent.length === 0 && ledger > 0 && position < 0 && peopleOf(received).several) {
    return { why: `You were owed ${money(ledger)} and ${peopleOf(received).names} say they sent you ${money(sumOf(received))}, so ${money(position)} would go back.`, next: null }
  }
  const before = ledger < 0 ? `you owed ${money(ledger)}` : ledger > 0 ? `you were owed ${money(ledger)}` : 'you were all square'
  const lines = [
    `Before these, ${before}.`,
    ...sent.map((p) => `You sent ${p.name} ${money(p.minor)}, not confirmed yet.${p.disputed ? ` ${p.name} says it hasn't arrived.` : ''}`),
    ...received.map((p) => `${p.name} says they sent you ${money(p.minor)}, not confirmed yet.`),
  ]
  return { why: lines.join(' '), next: null }
}

export function positionWords(i: PositionWordsInput): { headline: string; why: string | null; next: string | null; /** `countingSentence`, where it applies. */ check?: string } {
  const sent = i.waiting.filter((p) => p.direction === 'sent')
  const received = i.waiting.filter((p) => p.direction === 'received')
  const headline = headlineOf(i, sent, received)
  const twice = (l: LookAlike) => lookAlikeSentence(l, i.currency)

  if (i.waiting.length === 0) return { headline, why: i.lookAlikes.map(twice).join(' ') || null, next: null }

  const only = i.waiting.length === 1 ? i.waiting[0]! : null
  let { why, next } = only ? (only.direction === 'sent' ? oneSent : oneReceived)(only, i.ledgerMinor, i.currency) : several(i, sent, received)

  // The pair the one waiting payment belongs to is said without "to Olivia": the sentence before has just named them (M11, M12).
  const own = only ? i.lookAlikes.find((l) => l.direction === only.direction && l.name === only.name && l.minor === only.minor) : undefined
  if (own) {
    why += ` ${own.count === 2 ? 'Two' : own.count} payments of ${print(own.minor, i.currency)} look the same, so ${onlyCounted(own.counted)} until that's sorted out.`
    // What is left once both are confirmed; where that cannot be said truthfully, nothing is said (the card and Settle up do).
    const left = -i.ledgerMinor - own.count * own.minor
    next = own.direction === 'sent' && own.count === 2 && left > 0 ? `If you sent both, ${print(left, i.currency)} is left once ${own.name} confirms them. If you sent one, take the other back in Settle up.` : null
  }
  const check = i.positionMinor < 0 && !i.held && received.length > 0 ? { check: countingSentence(received, i.currency) } : {}
  return { headline, why: [why, ...i.lookAlikes.filter((l) => l !== own).map(twice)].join(' '), next, ...check }
}

/** The receiver's card (M20 to M24, M26). before/now = the RECEIVER's position without and with this payment. */
export function confirmWords(i: {
  sender: string
  currency: string
  paymentMinor: number
  beforeMinor: number
  nowMinor: number
  expectedNothing: boolean
  canDispute: boolean
}): { first: string | null; outcome: string | null; tone: 'plain' | 'warn' } {
  const money = (m: number) => print(m, i.currency)
  const { sender, beforeMinor: before, nowMinor: now } = i
  const nothingYet = " Nothing to pay back until you've confirmed it."
  let first: string | null = null
  let arrived: string | null = null
  let didnt = ''
  let after = ''
  let warn = false
  if (before < 0) {
    first = `You already owed ${money(before)}, so this would be money to pay back.`
    arrived = `If it arrived, you owe ${money(now)}.`
    didnt = `If it didn't, you owe ${money(before)} once ${sender} takes it back.`
    warn = true
  } else if (before === 0) {
    first = 'You were all square, so this would be money to pay back.'
    arrived = `If it arrived, you owe ${money(now)}.`
    didnt = `If it didn't, you're all square again once ${sender} takes it back.`
    after = nothingYet
    warn = true
  } else if (now !== 0) {
    didnt = `If it didn't, you're owed ${money(before)} again once ${sender} takes it back.`
    if (now > 0) arrived = `If it arrived, ${money(now)} is left to come.`
    else {
      first = `You were owed ${money(before)}, so ${money(now)} of this is extra.`
      arrived = `If it arrived, you owe ${money(now)} back.`
      after = nothingYet
      warn = true
    }
  }
  if (i.expectedNothing && before > 0) {
    first = [`Settle up wasn't expecting anything from ${sender}, so it's worth checking.`, first].filter(Boolean).join(' ')
    warn = true
  }
  const outcome = arrived === null ? null : i.canDispute ? `${arrived} ${didnt}${after}` : arrived
  return { first, outcome, tone: warn ? 'warn' : 'plain' }
}

export interface SumLine {
  key: string
  label: string
  /** Signed: above 0 = in your favour. */
  minor: number
  note?: string
}

export interface SumRow {
  key: string
  label: string
  sign: '' | '+' | '−' | '='
  spoken: '' | 'plus' | 'less' | 'comes to'
  amount: string
  /** Never below 0. */
  minor: number
  note?: string
  strong: boolean
}

/**
 * 141 section 2.1: the amounts that make the result bigger first, then the ones that make it smaller, then the result, all positive. A reader who
 * adds and takes away exactly what is printed gets the last row: where the lines do not come to the result (old pennies on a frozen trip) a
 * "Rounding" row makes up the difference. With a result of nothing, the first line says which side is the bigger one.
 */
export function sumRows(lines: SumLine[], result: { label: string; minor: number }, currency: string): SumRow[] {
  const rounding = result.minor - lines.reduce((s, l) => s + l.minor, 0)
  const all = (rounding === 0 ? lines : [...lines, { key: 'rounding', label: 'Rounding', minor: rounding }])
  const side = Math.sign(result.minor) || Math.sign(all[0]?.minor ?? 0) || 1
  const shown = all.filter((l) => l.minor !== 0)
  const ordered = [...shown.filter((l) => Math.sign(l.minor) === side), ...shown.filter((l) => Math.sign(l.minor) !== side)]
  const row = (key: string, label: string, sign: SumRow['sign'], minor: number, note?: string): SumRow => ({
    key,
    label,
    sign,
    spoken: sign === '+' ? 'plus' : sign === '−' ? 'less' : sign === '=' ? 'comes to' : '',
    amount: print(minor, currency),
    minor: Math.abs(minor),
    ...(note ? { note } : {}),
    strong: sign === '=',
  })
  return [
    ...ordered.map((l, k) => row(l.key, l.label, k === 0 ? '' : Math.sign(l.minor) === side ? '+' : '−', l.minor, l.note)),
    row('result', result.label, '=', result.minor),
  ]
}

/**
 * The `shareNote` of the sums (M55, M56, M57): what of "Your share of everything" is nobody's yet. `itemsMinor` is the items nobody has picked;
 * `pendingMinor` all of the share that is pending, which also has receipt totals that are on no item.
 */
export function shareNoteWords(currency: string, itemsMinor: number, pendingMinor: number): string | undefined {
  if (pendingMinor <= 0) return undefined
  const rest = pendingMinor - itemsMinor
  return rest > 0
    ? `${print(itemsMinor, currency)} of that is items nobody has picked yet. They count as yours for now. ${print(rest, currency)} more is service or rounding that isn't on any item.`
    : `${print(pendingMinor, currency)} of that is receipts nobody has picked from yet. They count as yours for now.`
}

/** "How this adds up": one sum, or two when something is waiting. */
export function positionSums(
  i: PositionWordsInput & {
    paidMinor: number
    shareMinor: number
    paidBackMinor: number
    receivedBackMinor: number
    shareNote?: string
    carried: Array<{ id: string; trip: string; person: string; minor: number /* signed */; moved: boolean }>
  },
): Array<{ heading: string | null; rows: SumRow[] }> {
  const { ledgerMinor: ledger, positionMinor: position, currency } = i
  const lines: SumLine[] = [
    { key: 'paid', label: 'You paid for the group', minor: i.paidMinor },
    { key: 'share', label: 'Your share of everything', minor: -i.shareMinor, note: i.shareNote },
    { key: 'sent', label: "You've paid back", minor: i.paidBackMinor },
    { key: 'received', label: 'Paid back to you', minor: -i.receivedBackMinor },
    ...i.carried.map((c) => {
      // moved away, the line counts the other way round from the debt it was
      const youOwed = c.moved ? c.minor > 0 : c.minor < 0
      return { key: `carried:${c.id}`, label: `${c.moved ? 'Now on' : 'From'} ${c.trip}: ${youOwed ? `you owed ${c.person}` : `${c.person} owed you`}`, minor: c.minor }
    }),
  ]
  const now = position < 0 ? (i.held ? HELD_RESULT : 'You owe') : position > 0 ? "You're owed" : 'All square'
  if (i.waiting.length === 0) return [{ heading: null, rows: sumRows(lines, { label: now, minor: position }, currency) }]

  const before = ledger < 0 ? 'You owed' : ledger > 0 ? 'You were owed' : 'You were all square'
  const sent = i.waiting.filter((p) => p.direction === 'sent')
  const received = i.waiting.filter((p) => p.direction === 'received')
  // one line for each person, and one more for what they say has not arrived
  const grouped = (list: Waiting[]) => {
    const out = new Map<string, Waiting>()
    for (const p of list) {
      const key = `${p.direction}:${p.personId}:${p.disputed}`
      out.set(key, { ...p, minor: p.minor + (out.get(key)?.minor ?? 0) })
    }
    return [...out.entries()]
  }
  const waiting: SumLine[] = [
    ...grouped(sent).map(([key, p]) => ({ key, label: p.disputed ? `You sent ${p.name}, who says it hasn't arrived` : `You sent ${p.name}, not confirmed yet`, minor: p.minor })),
    ...grouped(received).map(([key, p]) => ({ key, label: `${p.name} says they sent you${p.disputed ? ". You said it hasn't arrived" : ''}`, minor: -p.minor })),
  ]
  const end =
    position > 0 && sent.length > 0 && ledger <= 0
      ? 'More than you owed'
      : position !== 0
        ? now
        : received.length === 0
          ? 'Nothing left to pay'
          : sent.length === 0
            ? 'Nothing left to come'
            : 'All square'
  return [
    { heading: null, rows: sumRows(lines, { label: before, minor: ledger }, currency) },
    { heading: "With what's not confirmed yet", rows: sumRows([{ key: 'before', label: before, minor: ledger }, ...waiting], { label: end, minor: position }, currency) },
  ]
}
