import { PriceByParts } from './PriceByParts'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useId, useState, type ReactNode } from 'react'
import { Badge, Button, Icon } from '../../../components/ui'
import type { OptionWithSelections, SectionWithOptions } from '../../../lib/queries/usePlanning'
import type { Trip } from '../../../types'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useCanSuggestOption } from '../lib/useCanSuggestOption'
import { useQuestionPasses, useVotes } from '../../../lib/queries/usePlanning'
import { AnswerControl } from './AnswerControl'
import { EveryonesAnswers } from './EveryonesAnswers'
import { useOptionPrice } from '../lib/useOptionPrice'
import { useQuestionAnswers } from '../lib/useQuestionAnswers'
import { bookingNoteText } from '../lib/bookingNote'
import { useActions } from '../../../lib/queries/useActions'
import { isIdeasBucket } from '../../../lib/ideasBucket'
import { SuggestOptionRow } from './SuggestionMeta'
import { TitleLink } from './TitleLink'
import { useTodos } from '../../../lib/queries/useTodos'
import { readableTitle } from '../../../lib/readableTitle'
import { CHANGE_ANY_TIME, NO_OPTIONS_NOTE, NO_OPTIONS_ORGANIZER_NOTE } from '../lib/answerCopy'
import type { CardChip, StripStep } from '../lib/questionCardModel'

export interface QuestionCardProps {
  trip: Trip
  /** The question with nested options and selections (`useSections` row). */
  section: SectionWithOptions
  /**
   * Organisers only. When present the card shows ONE "Manage" button that
   * calls this (the Manage sheet is slice 2D). Nothing else organiser-only
   * renders inside the card.
   */
  onManage?: () => void
  /**
   * Price slot: rendered under each option row and under the decided option.
   * Defaults to the one price display (computeOptionPrice + PriceTag).
   */
  renderPrice?: (option: OptionWithSelections, section: SectionWithOptions) => ReactNode
  /** Override the starting state of the answer area (default: open only while this person still owes an answer). */
  defaultExpanded?: boolean
  /** Option ids with a live booking (Booked state). Legacy `option.status === 'booked'` is read from the options. */
  bookedOptionIds?: ReadonlySet<string>
  /** Booked state detail line, e.g. "Booked · £1,989.60 paid by Chloe · ref HMX42". */
  bookedSummary?: ReactNode
  /** Decided state sub-line for participants. Defaults to "Tim is booking this", read from the question's follow-up to-do. */
  bookingNote?: ReactNode
  /** Extra content under the card body (Phase 4: "Mark booked" and the like belong in Manage, not here). */
  footer?: ReactNode
  /** Option to emphasise and scroll to inside the answer control (the item sheet passes the tapped option). */
  focusOptionId?: string | null
  className?: string
}

const TONE_TO_BADGE: Record<CardChip['tone'], 'warning' | 'success' | 'info' | 'neutral'> = {
  warning: 'warning',
  success: 'success',
  info: 'info',
  neutral: 'neutral',
}

/** Read-only "who chose what" for ordinary participants of an Own choice question (only mounted while results are visible). */
function ParticipantChoices({ trip, section }: { trip: Trip; section: SectionWithOptions }) {
  const { data: participants } = useParticipants(trip.id)
  const { data: votes } = useVotes(trip.id)
  const { passes } = useQuestionPasses(trip.id)
  return (
    <EveryonesAnswers
      participantView
      trip={trip}
      section={section}
      participants={participants ?? []}
      votes={votes ?? []}
      passes={passes}
      fallbackCurrency={trip.base_currency || 'GBP'}
    />
  )
}

function LifecycleStrip({ steps }: { steps: StripStep[] }) {
  return (
    <ol aria-label="Progress" className="flex flex-wrap items-center gap-2 text-meta text-[var(--text-muted)]">
      {steps.map((step, i) => (
        <li key={step.key} aria-current={step.state === 'current' ? 'step' : undefined} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden="true" className="h-px w-4 bg-[var(--border-default)]" />}
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${step.state === 'todo' ? 'bg-[var(--border-control)]' : 'bg-[var(--text-primary)]'}`} />
          <span className={step.state === 'current' ? 'font-semibold text-[var(--text-primary)]' : ''}>{step.label}</span>
          <span className="sr-only">{step.state === 'done' ? ' (done)' : step.state === 'current' ? ' (current)' : ' (to do)'}</span>
        </li>
      ))}
    </ol>
  )
}

/**
 * One card per question, four states (proposal 5.3):
 *   Open, needs your answer · Open, answered · Decided · Booked
 * plus the muted "Closed — no decision recorded" for an undecided question on
 * a Finished trip. Always shows the Open → Decided → Booked strip, the chip
 * from the answers engine, "N of M answered" and the deadline.
 *
 * The answer area is the shared AnswerControl, expanded while this person
 * still owes an answer and collapsed to a one-line summary once they have
 * answered ("Change" re-opens it). Organiser actions sit behind `onManage`.
 */
export function QuestionCard({ trip, section, onManage, renderPrice, defaultExpanded, bookedOptionIds, bookedSummary, bookingNote, footer, focusOptionId = null, className = '' }: QuestionCardProps) {
  const titleId = useId()
  const bodyId = useId()
  const { card, control, headcount, viewer } = useQuestionAnswers(trip, section, { bookedOptionIds })
  const { data: participants } = useParticipants(trip.id)
  const { data: actions } = useActions(trip.id)
  const computedBookingNote = card.stage === 'decided' ? bookingNoteText({ sectionMetadata: section.metadata, actions, participants, viewerId: viewer.userId }) : null
  const readOnly = !!tripWriteState(trip).readOnly
  // While to-dos wait for the reply nothing is asked for.
  const { holding } = useTodos(trip.id)
  const chip = holding && card.chip?.tone === 'warning' ? null : card.chip
  const title = readableTitle(card.title).text
  const canSuggest = useCanSuggestOption(trip, section, viewer, !!onManage)
  const [expanded, setExpanded] = useState(defaultExpanded ?? card.defaultExpanded)
  const [showAll, setShowAll] = useState(false)
  const [showChoices, setShowChoices] = useState(false)

  const priceOf = useOptionPrice(trip, section, headcount, card.stage === 'decided' || card.stage === 'booked')
  const decidedOption = card.decided ? section.options.find((o) => o.id === card.decided!.optionId) : undefined
  const decidedPrice = (() => {
    if (!decidedOption) return null
    if (renderPrice) return renderPrice(decidedOption, section)
    const p = priceOf(decidedOption)
    return p ? <PriceByParts price={p} className="w-full" /> : null
  })()

  return (
    <article aria-labelledby={titleId} className={`space-y-3 ${className}`}>
      <header className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h3 id={titleId} className="min-w-0 flex-1 break-words text-body font-semibold text-[var(--text-primary)]">
            {title}
          </h3>
          {onManage && (
            <Button variant="secondary" size="sm" className="shrink-0" onClick={onManage} aria-label={`Manage question: ${title}`}>
              Manage
            </Button>
          )}
        </div>
        {chip && <Badge variant={TONE_TO_BADGE[chip.tone]}>{chip.label}</Badge>}
        <p className="text-meta text-[var(--text-muted)]">{card.subtitle}</p>
        {card.autoDecideNote && <p className="text-meta text-[var(--text-muted)]">{card.autoDecideNote}</p>}
        {card.closedNote && <p className="text-meta text-[var(--text-secondary)]">{card.closedNote}</p>}
      </header>

      {card.strip && <LifecycleStrip steps={card.strip} />}

      <div id={bodyId} className="space-y-3">
        {card.stage === 'open' && (
          <>
            {expanded ? (
              <AnswerControl
                trip={trip}
                section={section}
                renderPrice={renderPrice}
                hideInstruction
                focusOptionId={focusOptionId}
                onAnswered={(plan) => {
                  // A pick-one answer is complete: tuck the options away.
                  if (control.mode === 'single' && plan.addedOptionId) setExpanded(false)
                }}
              />
            ) : (
              <div className="space-y-1">
                {control.mySummary && <p className="text-body font-medium text-[var(--text-primary)]">{control.mySummary}</p>}
                {control.results.leaderLabel && <p className="text-meta text-[var(--text-secondary)]">{control.results.leaderLabel}</p>}
                {control.results.hiddenNote && <p className="text-meta text-[var(--text-muted)]">{control.results.hiddenNote}</p>}
                {(!readOnly || card.viewerState === 'no_options') && (
                  <p className="text-meta text-[var(--text-muted)]">
                    {card.viewerState === 'no_options' ? (onManage ? NO_OPTIONS_ORGANIZER_NOTE : NO_OPTIONS_NOTE) : CHANGE_ANY_TIME}
                  </p>
                )}
              </div>
            )}
            {card.viewerState !== 'not_applicable' && card.viewerState !== 'no_options' && (
              <Button variant="secondary" size="sm" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded((v) => !v)}>
                {isIdeasBucket(section) ? (expanded ? 'Hide ideas' : 'Show ideas') : readOnly ? (expanded ? 'Hide options' : 'See options') : expanded ? 'Done' : control.mode === 'own' ? 'Change' : 'Change my answer'}
              </Button>
            )}
            {canSuggest && <SuggestOptionRow tripId={trip.id} sectionId={section.id} onAdded={() => setExpanded(true)} />}
          </>
        )}

        {(card.stage === 'decided' || card.stage === 'booked') && (
          <>
            {card.decided ? (
              <div className="flex items-start gap-3 rounded-card bg-[var(--surface-sunken)] px-4 py-3">
                <Icon name="check" size={20} />
                <div className="min-w-0 flex-1">
                  <span className="block break-words text-body font-medium text-[var(--text-primary)]">{readableTitle(card.decided.title).text}</span>
                  <TitleLink title={card.decided.title} />
                  {decidedPrice}
                </div>
              </div>
            ) : (
              card.ownClosedLabel && <p className="text-body font-medium text-[var(--text-primary)]">{card.ownClosedLabel}</p>
            )}
            {card.stage === 'booked' && bookedSummary && <div className="text-meta text-[var(--text-secondary)]">{bookedSummary}</div>}
            {card.stage === 'decided' && (bookingNote ?? computedBookingNote) && <p className="text-meta text-[var(--text-secondary)]">{bookingNote ?? computedBookingNote}</p>}
            {control.mySummary && <p className="text-meta text-[var(--text-muted)]">{control.mySummary}</p>}
            <Button variant="quiet" size="sm" aria-expanded={showAll} aria-controls={bodyId} onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Hide options and answers' : 'See all options and answers'}
            </Button>
            {showAll && <AnswerControl trip={trip} section={section} closed renderPrice={renderPrice} hideInstruction focusOptionId={focusOptionId} />}
          </>
        )}

        {/* Own choice: everyone can see what everyone chose in every state, including closed and finished. */}
        {control.mode === 'own' && control.results.visible && card.viewerState !== 'no_options' && (
          <>
            <Button variant="quiet" size="sm" aria-expanded={showChoices} onClick={() => setShowChoices((v) => !v)}>
              {showChoices ? 'Hide what everyone chose' : 'See what everyone chose'}
            </Button>
            {showChoices && <ParticipantChoices trip={trip} section={section} />}
          </>
        )}
      </div>

      {footer}
    </article>
  )
}
