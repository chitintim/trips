import { PriceByParts } from './PriceByParts'
import { Fragment, useState } from 'react'
import { Badge, Button, Disclosure, Icon, Modal, SheetDone } from '../../../components/ui'
import { useSections, useVotes, useQuestionPasses, type SectionWithOptions } from '../../../lib/queries/usePlanning'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useActions } from '../../../lib/queries/useActions'
import { isIdeasBucket } from '../../../lib/ideasBucket'
import { useQuestionAnswers } from '../lib/useQuestionAnswers'
import { useCanSuggestOption } from '../lib/useCanSuggestOption'
import { useOptionPrice } from '../lib/useOptionPrice'
import { bookingNoteText } from '../lib/bookingNote'
import { CARD_CHIP } from '../lib/questionCardModel'
import { ANSWERS_CLOSED, CHANGE_ANY_TIME } from '../lib/answerCopy'
import { ANSWER_BY_CLASS } from '../lib/answerByClass'
import { TitleLink } from './TitleLink'
import { answerByTone } from '../../plan/lib/questionsModel'
import { useTodos } from '../../../lib/queries/useTodos'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { readableTitle } from '../../../lib/readableTitle'
import { AnswerControl } from './AnswerControl'
import { EveryonesAnswers } from './EveryonesAnswers'
import { SuggestOptionRow } from './SuggestionMeta'
import { QuestionManageSheet } from './QuestionManageSheet'
import type { Trip } from '../../../types'

export interface QuestionSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  sectionId: string
  /** Organisers get "Manage" inside. */
  canManage: boolean
  /** Option ids with a live booking (the Booked state). */
  bookedOptionIds?: ReadonlySet<string>
}

/**
 * Everything about one question: what it asks, how far along it is, the options (with price and how many chose each), your answer, who answered
 * what, suggesting an option, and Manage for organisers. The list shows only a title and one line.
 */
export function QuestionSheet({ sectionId, ...props }: QuestionSheetProps) {
  const { data: sections } = useSections(props.trip.id)
  const section = (sections ?? []).find((s) => s.id === sectionId)
  // Deleted while open: nothing to show.
  return section ? <QuestionSheetBody {...props} section={section} /> : null
}

function QuestionSheetBody({ isOpen, onClose, trip, section, canManage, bookedOptionIds }: Omit<QuestionSheetProps, 'sectionId'> & { section: SectionWithOptions }) {
  const { card, control, headcount, viewer } = useQuestionAnswers(trip, section, { bookedOptionIds })
  const { data: participants } = useParticipants(trip.id)
  const { data: votes } = useVotes(trip.id)
  const { passes } = useQuestionPasses(trip.id)
  const { data: actions } = useActions(trip.id)
  const canSuggest = useCanSuggestOption(trip, section, viewer, canManage)
  const [managing, setManaging] = useState(false)

  const settled = card.stage === 'decided' || card.stage === 'booked'
  const priceOf = useOptionPrice(trip, section, headcount, settled)
  const decidedOption = card.decided ? section.options.find((o) => o.id === card.decided!.optionId) : undefined
  const price = decidedOption ? priceOf(decidedOption) : null
  // the winner is one of the rows below (an own-choice question has no single winner)
  const inList = !!card.decided && control.mode !== 'own' && control.rows.some((r) => r.optionId === card.decided!.optionId)
  const note = card.stage === 'decided' ? bookingNoteText({ sectionMetadata: section.metadata, actions, participants, viewerId: viewer.userId }) : null
  const { holding } = useTodos(trip.id)
  // Nothing is owed while to-dos wait for the reply, or on an archived trip.
  const owes = !holding && !tripWriteState(trip).readOnly && card.chip?.label === CARD_CHIP.needsAnswer
  const title = readableTitle(card.title).text
  const readOnly = !!tripWriteState(trip).readOnly
  const ideas = isIdeasBucket(section)
  // Choices here save on the tap, so the sheet ends in "Done". An own choice has its own Save button and gets none.
  const savesOnTap = !settled && !readOnly && control.gate.canAnswer && control.mode !== 'own'
  const closedLabel = control.gate.disabledLabel ?? card.ownClosedLabel ?? (settled ? ANSWERS_CLOSED : null)
  const meta = [
    card.counts.label || null,
    card.deadline && <span className={ANSWER_BY_CLASS[answerByTone(card.deadline, owes)]}>{card.deadline.label}</span>,
    closedLabel,
  ].filter(Boolean)

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} size="md" title={title}>
        <div className="space-y-4">
          {section.description && <p className="break-words text-body text-[var(--text-secondary)]">{section.description}</p>}
          <div className="space-y-1">
            {settled && <Badge variant="success">{card.stage === 'booked' ? 'Booked' : 'Decided'}</Badge>}
            {owes && <Badge variant="warning">{CARD_CHIP.needsAnswer}</Badge>}
            {meta.length > 0 && (
              <p className="text-meta text-[var(--text-muted)]">
                {meta.map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && ' · '}
                    {part}
                  </Fragment>
                ))}
              </p>
            )}
            {card.autoDecideNote && <p className="text-meta text-[var(--text-muted)]">{card.autoDecideNote}</p>}
            {card.closedNote && <p className="text-meta text-[var(--text-secondary)]">{card.closedNote}</p>}
          </div>

          {/* drawn here only where the list below does not show the winner: it is marked there, and was otherwise drawn twice (triage F8) */}
          {card.decided && !inList && (
            <div className="flex items-start gap-3 rounded-card bg-[var(--surface-sunken)] px-4 py-3">
              <Icon name="check" size={20} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-body font-medium text-[var(--text-primary)]">{readableTitle(card.decided.title).text}</p>
                <TitleLink title={card.decided.title} />
                {price && <PriceByParts price={price} />}
                {note && <p className="text-meta text-[var(--text-secondary)]">{note}</p>}
              </div>
            </div>
          )}
          {inList && note && <p className="text-meta text-[var(--text-secondary)]">{note}</p>}
          <AnswerControl trip={trip} section={section} closed={settled} chosenOptionId={inList ? card.decided!.optionId : null} hideInstruction={card.stage !== 'open' || ideas} hideClosedLabel />
          {/* The control says this itself once you have answered; the ideas say it from the start. */}
          {ideas && savesOnTap && control.myState === 'unanswered' && <p className="text-meta text-[var(--text-muted)]">{CHANGE_ANY_TIME}</p>}

          {canSuggest && <SuggestOptionRow tripId={trip.id} sectionId={section.id} />}

          {/* For others, as before the redesign: the list (with who has not answered) is for own-choice questions; on a group choice the faces say who chose what. */}
          {control.results.visible && (canManage || control.mode === 'own') && card.viewerState !== 'no_options' && (
            <div className="border-y border-[var(--border-subtle)] [&>div>button]:px-0">
              <Disclosure title="Who answered what">
                <div className="pb-4">
                  <EveryonesAnswers
                    participantView={!canManage}
                    trip={trip}
                    section={section}
                    participants={participants ?? []}
                    votes={votes ?? []}
                    passes={passes}
                    fallbackCurrency={trip.base_currency || 'GBP'}
                  />
                </div>
              </Disclosure>
            </div>
          )}

          {canManage && (
            <Button variant="secondary" fullWidth onClick={() => setManaging(true)} aria-label={`Manage question: ${title}`}>
              Manage
            </Button>
          )}
        </div>
        {savesOnTap && <SheetDone primary onDone={onClose} />}
      </Modal>
      {canManage && managing && <QuestionManageSheet isOpen={isOpen} onClose={() => setManaging(false)} tripId={trip.id} sectionId={section.id} />}
    </>
  )
}
