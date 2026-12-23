/**
 * Pure logic behind Plan's Questions and Days lenses (proposal 5.1, 5.3, 5.8).
 *
 * - `groupQuestions`: one list of questions grouped Open -> Decided -> Booked -> Closed, "needs your answer" first inside Open. Stage and viewer state come
 *   from `buildQuestionCardModel`, so the grouping always agrees with the chip
 *   on the card and with the to-dos engine.
 * - `defaultLens`: Questions while the viewer owes an answer, otherwise Days.
 * - `questionsEmptyState`: truthful empty copy.
 * - `selectDaysItems`: what the Days lens shows (no open-question options).
 *
 * - `questionStatusLine`: the one line under a question's title in the list, with its answer-by part apart so only that part is coloured.
 *
 * No React, no vote logic: answering is AnswerControl / useAnswer.
 */
import { selectDaysItems } from './planList'
import { getDeadlineUrgency } from '../../../components/ui/Deadline/Deadline'
import { readableTitle } from '../../../lib/readableTitle'
import {
  buildQuestionCardModel,
  type CardInput,
  type CardSection,
  type CardStage,
  type QuestionCardModel,
} from '../../decisions/lib/questionCardModel'
import { isIdeasBucket } from '../../../lib/ideasBucket'
import type { PlanItem } from './planItems'

export type PlanLens = 'questions' | 'days' | 'map'

export interface GroupableSection extends CardSection {
  order_index?: number | null
}

export interface GroupQuestionsInput<S extends GroupableSection> {
  sections: ReadonlyArray<S>
  userId: string | null
  votes: CardInput['votes']
  passes: CardInput['passes']
  participants: CardInput['participants']
  trip: CardInput['trip']
  bookedOptionIds?: ReadonlySet<string>
  /** Organizers also see an open question that has no live options yet, so it can be given some (Manage > Add option). */
  canManage?: boolean
  now?: Date
}

export interface QuestionEntry<S extends GroupableSection> {
  section: S
  stage: CardStage
  needsAnswer: boolean
}

export interface QuestionGroups<S extends GroupableSection> {
  /** Open questions: needs-your-answer first, then answered (original order inside each). */
  open: QuestionEntry<S>[]
  decided: QuestionEntry<S>[]
  booked: QuestionEntry<S>[]
  /** "Closed, no decision": never decided and the trip is over (or the question was closed). Collapsed in the UI. */
  closed: QuestionEntry<S>[]
  /** Open questions the viewer still owes an answer to. */
  needsAnswerCount: number
  /** open + decided + booked + closed. */
  total: number
}

/**
 * A question with no live option has nothing to answer, so participants do not
 * see it. Organizers still do, otherwise it would be invisible and could never
 * be given options. Decided questions always show.
 */
export function isListable(section: GroupableSection, canManage = false): boolean {
  if (section.status === 'completed') return true
  if (canManage) return true
  return section.options.some((o) => o.status !== 'cancelled')
}

export function groupQuestions<S extends GroupableSection>(input: GroupQuestionsInput<S>): QuestionGroups<S> {
  const open: QuestionEntry<S>[] = []
  const answered: QuestionEntry<S>[] = []
  const decided: QuestionEntry<S>[] = []
  const booked: QuestionEntry<S>[] = []
  const closed: QuestionEntry<S>[] = []

  for (const section of input.sections) {
    if (!isListable(section, input.canManage)) continue
    const model = buildQuestionCardModel({
      section,
      userId: input.userId,
      votes: input.votes,
      passes: input.passes,
      participants: input.participants,
      trip: input.trip,
      bookedOptionIds: input.bookedOptionIds,
      now: input.now,
    })
    const entry: QuestionEntry<S> = { section, stage: model.stage, needsAnswer: model.viewerState === 'needs_answer' && model.stage === 'open' && !isIdeasBucket(section) }
    if (model.stage === 'open') (entry.needsAnswer ? open : answered).push(entry)
    else if (model.stage === 'decided') decided.push(entry)
    else if (model.stage === 'booked') booked.push(entry)
    else closed.push(entry)
  }

  const needsAnswerCount = open.length
  const openAll = [...open, ...answered]
  return {
    open: openAll,
    decided,
    booked,
    closed,
    needsAnswerCount,
    total: openAll.length + decided.length + booked.length + closed.length,
  }
}

/** Questions while the viewer owes any answer, otherwise Days. Never Map. */
export function defaultLens(groups: Pick<QuestionGroups<GroupableSection>, 'needsAnswerCount'>): PlanLens {
  return groups.needsAnswerCount > 0 ? 'questions' : 'days'
}

/** "Answer all (n)" shows when the viewer owes two or more answers. */
export function showAnswerAll(needsAnswerCount: number): boolean {
  return needsAnswerCount >= 2
}

/** `?open=answer-all` (handled by the trip shell). */
export const ANSWER_ALL_SEARCH = '?open=answer-all'

/** Group headings, matched to what each group holds. */
export const GROUP_HEADINGS = { open: 'Open', alsoOpen: 'Also open', decided: 'Decided', booked: 'Booked', closed: 'Closed with no answer' } as const

export function groupHeading(label: string, count: number): string {
  return `${label} (${count})`
}

export interface StatusLineInput {
  card: Pick<QuestionCardModel, 'stage' | 'viewerState' | 'counts' | 'deadline' | 'decided' | 'ownClosedLabel'>
  /** The row sits under "Needs your answer": the heading already says so. */
  needsAnswer?: boolean
  canManage?: boolean
  now?: number
}

export type AnswerByTone = 'muted' | 'warn' | 'danger'

/** Colour of "answer by ...": only while the viewer still owes the answer. Amber with two days or less left, red once it has passed. */
export function answerByTone(deadline: { iso: string; passed: boolean }, owes: boolean, now: number = Date.now()): AnswerByTone {
  if (!owes) return 'muted'
  if (deadline.passed) return 'danger'
  return getDeadlineUrgency(deadline.iso, now) === 'urgent' ? 'warn' : 'muted'
}

export interface StatusLine {
  /** Everything before the answer-by part ('' when there is nothing). */
  text: string
  deadline: { label: string; tone: AnswerByTone } | null
}

/** One status line under a question's title: what was chosen, or whether you have answered, how many have and by when. */
export function questionStatusLine({ card, needsAnswer = false, canManage = false, now }: StatusLineInput): StatusLine {
  const plain = (text: string): StatusLine => ({ text, deadline: null })
  if (card.stage === 'decided' || card.stage === 'booked') {
    const chosen = card.decided ? readableTitle(card.decided.title).text : null
    return plain(chosen ?? card.ownClosedLabel ?? (card.stage === 'booked' ? 'Booked' : 'Decided'))
  }
  if (card.stage === 'closed') return plain(card.counts.label || 'Nobody answered')
  if (card.viewerState === 'no_options') return plain(canManage ? 'No options yet. Add some so people can answer.' : 'No options yet.')
  const mine = card.viewerState === 'answered' ? 'You’ve answered' : card.viewerState === 'needs_answer' && !needsAnswer ? 'Not answered yet' : ''
  return {
    text: [mine, card.counts.label].filter(Boolean).join(' · '),
    // A row under "Needs your answer" is one the viewer owes; nothing is owed while to-dos are held, so nothing is coloured then.
    deadline: card.deadline ? { label: card.deadline.label, tone: answerByTone(card.deadline, needsAnswer, now) } : null,
  }
}

export interface QuestionsEmptyState {
  title: string
  description: string
  /** Organisers get "Ask the group" and the starter questions. */
  showAsk: boolean
  showStarters: boolean
}

/**
 * Empty states (5.8). Only called when there is nothing to list.
 * `allClear` is the separate, positive state: questions exist but none is open.
 */
export function questionsEmptyState(isOrganizer: boolean, tripFinished = false): QuestionsEmptyState {
  // A finished trip has nothing to ask: no "Ask the group" button that opens a chooser with nothing useful in it.
  if (tripFinished) {
    return { title: 'No questions were asked.', description: 'This trip is over, so nothing is waiting on an answer.', showAsk: false, showStarters: false }
  }
  return {
    title: 'No questions yet.',
    description: "When the group needs to decide something, it'll show up here.",
    showAsk: isOrganizer,
    showStarters: isOrganizer,
  }
}

/** One quiet line shown above Decided when nothing is open but things have been decided. */
export const NOTHING_OPEN_NOTE = 'Nothing is open right now.'

export function daysBannerText(needsAnswerCount: number): string | null {
  if (needsAnswerCount <= 0) return null
  return `${needsAnswerCount} question${needsAnswerCount === 1 ? ' needs' : 's need'} your answer`
}

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

export interface DaysItems {
  /** Events plus booked/decided items; the board puts the dated ones on their day. */
  scheduled: PlanItem[]
  /** Decided or booked, but with no event/date yet: the small "Not scheduled yet" group. */
  notScheduled: PlanItem[]
}

// The rule itself is shared with the assistant (planList.ts).
export { selectDaysItems }

/**
 * What the Map lens pins. Like the Days lens it never shows the options that LOST a decided question (they used to stay on the map as hollow
 * "(proposed)" pins for ever), but unlike it, options of a still-open question do show (hollow, "proposed"): the map is where people look at where
 * the choices are.
 */
export function selectMapItems(items: ReadonlyArray<PlanItem>, decidedSectionIds: ReadonlySet<string>): PlanItem[] {
  return items.filter((item) => {
    if (item.idKind === 'event') return true
    if (!item.sectionId || !decidedSectionIds.has(item.sectionId)) return true
    return item.isUnscheduledWinner || item.stage === 'booked'
  })
}
