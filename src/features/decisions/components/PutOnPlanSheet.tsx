import { datesUndecided } from '../../../lib/tripDates'
import { useEffect, useState } from 'react'
import { readableTitle } from '../../../lib/readableTitle'
import { Button, Modal, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { putOnPlan } from '../../../lib/queries/atomicSaves'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { newClientId, useSubmitGuard } from '../../../lib/submitGuard'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { shortDate } from '../lib/decideSheetModel'
import { PlanWhenFields } from './PlanWhenFields'
import type { Trip } from '../../../types'
import { buildPlanEvent } from '../lib/payloads'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

// one-primary: the form and the "already on the plan" answer never show together.
export interface PutOnPlanTarget {
  optionId: string
  title: string
  description?: string | null
  placeId?: string | null
  /** timeline_event_category value. */
  category?: string | null
  /** Prefill from the option, when it carries a date. */
  date?: string | null
  startTime?: string | null
}

export interface PutOnPlanSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  target: PutOnPlanTarget | null
  /** Called after "View on the plan", for a parent sheet that would otherwise stay on top of the plan. */
  onView?: () => void
}

/**
 * "Put it on the plan" for a question that is ALREADY decided: one day (and
 * optional time), one insert of a timeline event carrying `source_option_id`
 * (so the option and the event are one item). Deciding and scheduling in one
 * step is the Decide sheet; this never closes a question.
 *
 * ONE server call (`put_on_plan`, W2-E): if the option is already on the plan
 * (a double tap, a second organiser, a stale screen) the entry that exists is
 * returned and nothing is made twice (BUG-PLAN-08, LIVE-UX-01). The server is
 * the check; the sheet only shows its answer. The same "already on the plan"
 * view appears up front when the loaded plan already has the entry.
 */
export function PutOnPlanSheet({ isOpen, onClose, trip, target, onView }: PutOnPlanSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const guard = useSubmitGuard()
  const navigate = useNavigate()
  const { data: events } = useTimeline(isOpen ? trip.id : undefined)
  // The entry the server answered with when the option turned out to be on the plan already.
  const [foundId, setFoundId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Made when the sheet opens, kept across retries
  const [eventId, setEventId] = useState(newClientId)
  const logActivity = useTripActivityLog(trip.id)
  const [date, setDate] = useState(trip.start_date)
  const [startTime, setStartTime] = useState('')

  useEffect(() => {
    if (isOpen) {
      setDate(target?.date || trip.start_date)
      setStartTime(target?.startTime || '')
      setEventId(newClientId())
      setFoundId(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, target?.optionId])

  if (!target) return null

  const entry = events?.find((e) => (foundId ? e.id === foundId : e.source_option_id === target.optionId))
  const existingId = saving ? null : (foundId ?? entry?.id ?? null)

  const viewOnPlan = () => {
    onClose()
    onView?.()
    navigate(`/${trip.id}?open=item:${existingId}`)
  }

  const handleSave = async () => {
    if (!user || !date) {
      showToast({ type: 'error', message: 'Please pick a day' })
      return
    }
    setSaving(true)
    try {
      const result = await putOnPlan({
        optionId: target.optionId,
        clientId: eventId,
        event: buildPlanEvent(target, date, startTime),
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.timeline(trip.id) })
      // Not created and not our own id: someone else's entry was there first. Show it instead of claiming a save.
      if (!result.created && result.id !== eventId) {
        setFoundId(result.id)
        return
      }
      if (result.created) logActivity({ verb: 'event_added', entity: { type: 'timeline_event', id: result.id, label: target.title } })
      showToast({ type: 'success', message: `"${readableTitle(target.title).text}" is on the plan for ${shortDate(date)}` })
      onClose()
    } catch (err) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.timeline(trip.id) })
      showToast({ type: 'error', message: "Couldn't put this on the plan", description: friendlyMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  if (existingId) {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        size="sm"
        title="Already on the plan"
        footer={
          <Button fullWidth onClick={viewOnPlan}>
            View on the plan
          </Button>
        }
      >
        <div className="space-y-2">
          <p className="break-words text-body font-semibold text-[var(--text-primary)]">{readableTitle(target.title).text}</p>
          <p className="text-body text-[var(--text-secondary)]">{entry ? `It's on ${shortDate(entry.event_date)}. ` : ''}Nothing was added twice.</p>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="sm"
      title="Put it on the plan"
      footer={
        <Button fullWidth onClick={() => void guard.run(handleSave)} isLoading={saving} missing={date ? null : { text: 'Pick a day.', field: 'put-on-plan-when' }}>
          Put it on the plan
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="break-words text-body font-semibold text-[var(--text-primary)]">{readableTitle(target.title).text}</p>
        <p className="text-body text-[var(--text-secondary)]">Pick a day, and a time if it has one.</p>
        <div id="put-on-plan-when">
          <PlanWhenFields tripStart={datesUndecided(trip) ? undefined : trip.start_date} tripEnd={trip.end_date} date={date} startTime={startTime} onDateChange={setDate} onStartTimeChange={setStartTime} />
        </div>
      </div>
    </Modal>
  )
}
