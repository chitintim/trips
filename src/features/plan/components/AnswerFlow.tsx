import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Modal, Badge, Button, ProgressBar } from '../../../components/ui'
import { readableTitle } from '../../../lib/readableTitle'
import { AnswerControl, HOW_TO_ANSWER, SHAPE_LABEL, useQuestionAnswers, type AnswerMode } from '../../decisions'
import { CARD_CHIP } from '../../decisions/lib/questionCardModel'
import { useTodos } from '../../../lib/queries/useTodos'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { freezeFlowIds, resolveFlowSteps, progressLabel, canAdvance, summariseFlow, type StepRecord } from '../lib/answerFlow'
import type { SectionWithOptions } from '../../../lib/queries/usePlanning'
import type { Trip } from '../../../types'

// one-primary: a step shows only "Next"; the finish screen shows only one of "Answer them now" and "Done".
export interface AnswerFlowProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  /**
   * Questions to step through (the caller filters/sorts them: the shell passes
   * the viewer's answer to-dos, the Questions lens its "needs me" list). The list
   * is frozen when the flow opens; each step then reads the live question from
   * this prop by id.
   */
  sections: SectionWithOptions[]
}

/** What Next says when there is nothing to go on with. */
const MISSING: Record<AnswerMode, string> = {
  single: 'Pick one first, or skip.',
  any: 'Pick at least one first, or skip.',
  ranked: 'Tap your favourite first, or skip.',
  own: 'Save your choices first, or skip.',
}

/**
 * The step-through "answer all" flow (`?open=answer-all`, `?open=question:<id>`):
 * one question per step using the one shared AnswerControl, with Back, Skip,
 * the pass option (rendered by the control), "Question 2 of 5" progress and a finish
 * screen that says exactly what was and was not answered.
 */
export function AnswerFlow({ isOpen, onClose, trip, sections }: AnswerFlowProps) {
  if (!isOpen) return null
  return <AnswerFlowSession onClose={onClose} trip={trip} sections={sections} />
}

function AnswerFlowSession({ onClose, trip, sections }: Pick<AnswerFlowProps, 'onClose' | 'trip' | 'sections'>) {
  // Frozen at open: answering a question must not shorten the list.
  const [ids] = useState(() => freezeFlowIds(sections))
  const steps = resolveFlowSteps(ids, sections)
  const [index, setIndex] = useState(0)
  const [done, setDone] = useState(false)
  const [records, setRecords] = useState<Record<string, StepRecord>>({})
  // Set by Next, Back and Finish: the button just tapped is gone, so the focus goes to the heading that took its place.
  const [moved, setMoved] = useState(false)
  const doneRef = useRef<HTMLHeadingElement>(null)

  const total = steps.length
  const current = steps[Math.min(index, Math.max(total - 1, 0))]
  const finished = done || total === 0

  const record = useCallback((id: string, next: StepRecord) => {
    setRecords((prev) => (prev[id]?.state === next.state && prev[id]?.closed === next.closed ? prev : { ...prev, [id]: next }))
  }, [])

  useEffect(() => {
    if (finished && moved) doneRef.current?.focus({ preventScroll: true })
  }, [finished, moved])

  const goNext = () => {
    setMoved(true)
    if (index >= total - 1) setDone(true)
    else setIndex((i) => i + 1)
  }

  const summary = summariseFlow(
    steps.map((s) => s.id),
    records
  )
  const skipped = summary.skippedIds.length

  const footer = finished ? (
    <div className="flex flex-wrap gap-2 [&>*]:flex-1">
      {skipped > 0 && (
        <Button variant="quiet" onClick={onClose}>
          Later
        </Button>
      )}
      {skipped > 0 ? (
        <Button
          onClick={() => {
            setIndex(Math.max(0, steps.findIndex((s) => s.id === summary.skippedIds[0])))
            setMoved(true)
            setDone(false)
          }}
        >
          Answer {skipped === 1 ? 'it' : 'them'} now
        </Button>
      ) : (
        <Button onClick={onClose}>Done</Button>
      )}
    </div>
  ) : (
    current && <StepFooter key={current.id} trip={trip} section={current} isLast={index === total - 1} onNext={goNext} />
  )

  return (
    <Modal isOpen onClose={onClose} size="lg" title="Your answers" footer={footer}>
      {finished ? (
        // Focus reads the words after a step; a live region as well would say them twice.
        <div className="space-y-2 py-6 text-center" role={moved ? undefined : 'status'}>
          <h3 ref={doneRef} tabIndex={-1} aria-describedby={summary.detail ? 'answer-flow-detail' : undefined} className="text-heading text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--action)]">
            {summary.headline}
          </h3>
          {summary.detail && <p id="answer-flow-detail" className="text-body text-[var(--text-secondary)]">{summary.detail}</p>}
        </div>
      ) : (
        current && (
          <QuestionStep
            key={current.id}
            trip={trip}
            section={current}
            progress={progressLabel(index, total)}
            fraction={(index + 1) / total}
            onRecord={record}
            takeFocus={moved}
            onBack={
              index === 0
                ? undefined
                : () => {
                    setMoved(true)
                    setIndex((i) => Math.max(0, i - 1))
                  }
            }
          />
        )
      )}
    </Modal>
  )
}

interface QuestionStepProps {
  trip: Trip
  section: SectionWithOptions
  progress: string
  fraction: number
  onRecord: (id: string, record: StepRecord) => void
  onBack?: () => void
  /** This step was moved to (not the one the sheet opened on): its heading takes the focus. */
  takeFocus: boolean
}

function QuestionStep({ trip, section, progress, fraction, onRecord, onBack, takeFocus }: QuestionStepProps) {
  const { control, card } = useQuestionAnswers(trip, section)
  const state = control.myState
  const closed = !control.gate.canAnswer
  const topRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const progressId = useId()

  // Report this step's state up; the control itself keeps the data in sync.
  useEffect(() => {
    onRecord(section.id, { state, closed })
  }, [onRecord, section.id, state, closed])

  // A new step starts at its top, whatever the last one was scrolled to.
  useEffect(() => {
    topRef.current?.scrollIntoView?.({ block: 'nearest' })
    if (takeFocus) headingRef.current?.focus({ preventScroll: true })
    // On arrival only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const info = [card.shape === 'own' ? 'Your own choice' : SHAPE_LABEL.group, card.counts.label, card.deadline?.label, control.gate.disabledLabel].filter(Boolean).join(' · ')
  // "Needs your answer" until answered, then "Answered". Nothing is asked for while to-dos wait for the reply, or on an archived trip.
  const { holding } = useTodos(trip.id)
  const asks = card.chip?.label === CARD_CHIP.needsAnswer
  const chip = asks && (holding || tripWriteState(trip).readOnly) ? null : card.chip

  return (
    <div ref={topRef} className="space-y-4">
      <div className="space-y-2">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <p id={progressId} className="text-meta text-[var(--text-secondary)]">
              Question {progress}
            </p>
            {chip && <Badge variant={chip.tone}>{chip.label}</Badge>}
          </div>
          {onBack && (
            <Button variant="quiet" size="sm" onClick={onBack}>
              Back
            </Button>
          )}
        </div>
        {/* The words above say the same, so the line is for the eye. */}
        <ProgressBar size="sm" value={Math.round(fraction * 100)} aria-hidden="true" />
      </div>

      <div className="space-y-1">
        <h3 ref={headingRef} tabIndex={-1} aria-describedby={progressId} className="break-words text-heading text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--action)]">
          {readableTitle(section.title).text}
        </h3>
        {section.description && <p className="break-words text-body text-[var(--text-secondary)]">{section.description}</p>}
        <p className="text-meta text-[var(--text-muted)]">{info}</p>
      </div>

      {!closed && <p className="text-body font-semibold text-[var(--text-primary)]">{HOW_TO_ANSWER[control.mode]}</p>}

      <div id="answer-flow-answer">
        <AnswerControl trip={trip} section={section} hideInstruction hideClosedLabel quiet />
      </div>
    </div>
  )
}

/** Pinned under the question: "Skip for now" while there is something to skip, and Next, which says what is missing rather than going grey. */
function StepFooter({ trip, section, isLast, onNext }: { trip: Trip; section: SectionWithOptions; isLast: boolean; onNext: () => void }) {
  const { control } = useQuestionAnswers(trip, section)
  const state = control.myState
  const closed = !control.gate.canAnswer
  const advance = canAdvance({ state, closed })

  return (
    <div className="flex flex-wrap items-start gap-2 [&>*]:flex-1">
      {state === 'unanswered' && !closed && (
        <Button variant="secondary" onClick={onNext}>
          Skip for now
        </Button>
      )}
      <Button fullWidth onClick={onNext} missing={advance ? null : { text: MISSING[control.mode], field: 'answer-flow-answer' }}>
        {isLast ? 'Finish' : 'Next'}
      </Button>
    </div>
  )
}
