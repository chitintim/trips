import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal, Button, Icon, IconButton, Input, SegmentedControl, Select, SheetForm, Stepper, useToast, ConfirmDiscardSheet, type MissingField } from '../../../components/ui'
import { useCreateTrip, useUpdateTrip } from '../../../lib/queries/useTrip'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import { TRIP_DATES_SECTION_TITLE } from '../../today'
import { ROUGH_COST_LABEL } from '../../people/lib/roughCost'
import { CURRENCY_LIST } from '../../expenses/lib/currencyList'
import { deviceZone, formatDateRange, tripToday } from '../../../lib/time'
import { newClientId, useSubmitGuard } from '../../../lib/submitGuard'
import { basicsBlockedReason, changedTripColumns, datesBlockedReason, movesBackwards, stageChoiceFor, STAGE_CHOICES, zoneOptions } from '../lib/tripWizard'
import type { TripUpdate } from '../../../types'
import type { Trip, TripStatus } from '../../../types'

type StepKey = 'basics' | 'dates' | 'extras'
type DatesMode = 'fixed' | 'vote'

interface CandidateRange {
  start: string
  end: string
}

export interface CreateTripWizardProps {
  isOpen: boolean
  onClose: () => void
  /**
   * When set, the wizard edits this trip instead of creating a new one:
   * fields seed from the record, dates are a plain start/end pair (no
   * "let the group vote" flow — that's a creation-time-only feature), the
   * extras step exposes a stage/status selector, and saving updates the
   * record rather than inserting one. Called by both "Edit trip" sites
   * (TripDetail's overflow menu, the admin trips console).
   */
  editTrip?: Trip | null
  /** Extra success callback (e.g. a caller-owned refetch/invalidate) on top of the wizard's own cache invalidation. */
  onSuccess?: () => void
}

const STEPS = [
  { key: 'basics', label: 'Trip' },
  { key: 'dates', label: 'Dates' },
  { key: 'extras', label: 'Details' },
]

const CURRENCY_OPTIONS = CURRENCY_LIST.slice(0, 12).map((c) => ({ value: c.code, label: `${c.code} — ${c.name}` }))

const NOT_SET_ZONE = { value: '', label: 'Not set (shown as UK time)' }

/**
 * Trip creation AND edit wizard (UX_REDESIGN Part 2 "Trip creation → guided
 * setup"; edit mode added to retire the legacy CreateTripModal fields-dump
 * — UPGRADE_MASTER_PLAN.md §5 Form & Flow Standard). Creating takes three
 * steps: (1) name + location, (2) dates and the trip's time zone — fixed
 * pickers, or "let the group vote" which makes a 'Trip dates' question — and
 * (3) visibility and a rough cost. The whole create is ONE call
 * (`create_trip_v2`, W2-E) with an id made when the wizard opens, so a double
 * tap or a retry cannot leave a half-made trip or a second one. New trips
 * start at "Who's coming". EDITING is a single page: every field at once,
 * only the columns that changed are saved, and moving the stage back past
 * where the dates put the trip needs a tick.
 */
export function CreateTripWizard({ isOpen, onClose, editTrip = null, onSuccess }: CreateTripWizardProps) {
  const navigate = useNavigate()
  const guard = useSubmitGuard()
  const createTrip = useCreateTrip()
  const updateTrip = useUpdateTrip(editTrip?.id ?? '')
  const { showToast } = useToast()

  const [step, setStep] = useState<StepKey>('basics')
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [datesMode, setDatesMode] = useState<DatesMode>('fixed')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [status, setStatus] = useState<TripStatus>('gathering_interest')
  const [candidates, setCandidates] = useState<CandidateRange[]>([
    { start: '', end: '' },
    { start: '', end: '' },
  ])
  const [estimatedCost, setEstimatedCost] = useState('')
  const [costCurrency, setCostCurrency] = useState('GBP')
  const [isPublic, setIsPublic] = useState(false)
  const [saving, setSaving] = useState(false)
  // Made when the wizard opens and kept across retries (see the header): the trip can only be made once.
  const [clientId, setClientId] = useState(newClientId)
  const [timeZone, setTimeZone] = useState(() => deviceZone())
  const [ackBackwards, setAckBackwards] = useState(false)
  // database.types.ts does not carry trips.time_zone until the coordinator regenerates it after the live apply
  const editTz = editTrip ? ((editTrip as unknown as { time_zone?: string | null }).time_zone ?? '') : ''

  const isDirty = editTrip
    ? name !== editTrip.name ||
      location !== editTrip.location ||
      startDate !== editTrip.start_date ||
      endDate !== editTrip.end_date ||
      stageChoiceFor(status) !== stageChoiceFor(editTrip.status) ||
      isPublic !== editTrip.is_public ||
      timeZone !== editTz
    : !!(name || location || startDate || endDate || candidates.some((c) => c.start || c.end) || estimatedCost)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty && !saving)

  const reset = () => {
    setStep('basics')
    if (editTrip) {
      setName(editTrip.name)
      setLocation(editTrip.location)
      setDatesMode('fixed')
      setStartDate(editTrip.start_date)
      setEndDate(editTrip.end_date)
      setStatus(stageChoiceFor(editTrip.status))
      setIsPublic(editTrip.is_public)
      setTimeZone(editTz)
    } else {
      setName('')
      setLocation('')
      setDatesMode('fixed')
      setStartDate('')
      setEndDate('')
      setStatus('gathering_interest')
      setIsPublic(false)
      setTimeZone(deviceZone())
    }
    setClientId(newClientId())
    setAckBackwards(false)
    setCandidates([
      { start: '', end: '' },
      { start: '', end: '' },
    ])
    setEstimatedCost('')
    setCostCurrency('GBP')
  }

  // Fresh-state guarantee (Form & Flow Standard §5.2): every open seeds
  // clean state — from the record being edited, or blank for a new trip —
  // rather than leaking whatever the previous open left behind (the wizard
  // instance persists across opens; its callers don't key-remount it).
  // Deliberately depends on `isOpen` alone, NOT `editTrip`: TripDetail keeps
  // a realtime subscription live while this modal is open, so re-seeding on
  // every `editTrip` reference change would wipe in-progress edits out from
  // under the user on an unrelated refetch (Form & Flow Standard §5.5,
  // refetch isolation) instead of only on a deliberate open.
  useEffect(() => {
    if (isOpen) reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  const handleClose = () =>
    confirmClose(() => {
      reset()
      onClose()
    })

  // ---- validation per step -------------------------------------------------
  const validRange = (r: CandidateRange) => r.start && r.end && r.end >= r.start
  const completeCandidates = candidates.filter(validRange)

  const basicsReason = basicsBlockedReason(name, location)
  const datesReason = datesBlockedReason({ mode: editTrip ? 'fixed' : datesMode, start: startDate, end: endDate, candidates })
  const canLeaveBasics = basicsReason === null
  const canLeaveDates = datesReason === null

  // What the step's button says when something is not filled in yet, and the field it moves to.
  const basicsMissing: MissingField | null = basicsReason ? { text: basicsReason, field: name.trim() ? 'trip-location' : 'trip-name' } : null
  const badChoice = candidates.findIndex((c, i) => !validRange(c) && (i < 2 || !!c.start || !!c.end))
  const datesField =
    datesMode === 'vote' && !editTrip ? (badChoice < 0 ? undefined : `trip-${candidates[badChoice].start ? 'to' : 'from'}-${badChoice}`) : startDate ? 'trip-end' : 'trip-start'
  const datesMissing: MissingField | null = datesReason ? { text: datesReason, field: datesField } : null

  const goNext = () => {
    if (step === 'basics') setStep('dates')
    else if (step === 'dates') setStep('extras')
  }

  // Editing: would the stage picked go back past where the dates put the trip? Then a tick is needed first.
  const backwards = !!editTrip && movesBackwards(status, editTrip, tripToday(editTrip as unknown as { time_zone?: string | null }))
  const zones = zoneOptions(new Date(), [timeZone, editTz])
  const zoneChoices = editTrip && editTz === '' ? [NOT_SET_ZONE, ...zones] : zones
  const editReason = editTrip ? basicsReason ?? datesReason ?? (backwards && !ackBackwards ? 'Tick the box to move the trip back a stage, or pick a later stage.' : null) : null

  const editMissing: MissingField | null =
    editTrip && editReason ? basicsMissing ?? datesMissing ?? { text: editReason, field: 'trip-back-ack' } : null

  const handleSaveEdit = async () => {
    if (!editTrip || editReason) return
    // Only what the person changed: the stage the daily job moved on, and dates someone else just set, are not written back over.
    const changed = changedTripColumns(editTrip as unknown as Parameters<typeof changedTripColumns>[0], {
      name,
      location,
      startDate,
      endDate,
      status,
      isPublic,
      timeZone,
    })
    if (Object.keys(changed).length === 0) {
      onClose()
      return
    }
    setSaving(true)
    try {
      await updateTrip.mutateAsync(changed as TripUpdate)
      showToast({ type: 'success', message: 'Trip updated' })
      onSuccess?.()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't update the trip", description: (err as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const costMissing: MissingField | null = Number(estimatedCost) < 0 ? { text: 'The rough cost can’t be negative.', field: 'trip-cost' } : null

  const handleCreate = async () => {
    if (!canLeaveBasics || !canLeaveDates || costMissing) return
    setSaving(true)
    try {
      // Trip dates: fixed, or the EARLIEST candidate range as placeholder.
      const sorted = [...completeCandidates].sort((a, b) => a.start.localeCompare(b.start))
      const tripStart = datesMode === 'fixed' ? startDate : sorted[0].start
      const tripEnd = datesMode === 'fixed' ? endDate : sorted[0].end
      const cost = parseFloat(estimatedCost)

      // ONE call: the trip, its organiser and (for "let the group choose") the dates question with its options. Sent again with the same id, it is the same trip.
      const tripId = await createTrip.mutateAsync({
        clientId,
        trip: {
          name: name.trim(),
          location: location.trim(),
          start_date: tripStart,
          end_date: tripEnd,
          status: 'gathering_interest',
          is_public: isPublic,
          time_zone: timeZone || null,
          ...(!Number.isNaN(cost) && cost > 0 ? { estimated_accommodation_cost: cost, accommodation_cost_currency: costCurrency } : {}),
        },
        datePoll: datesMode === 'vote' ? { ranges: sorted.map((r) => ({ start: r.start, end: r.end, title: formatDateRange(r.start, r.end) })) } : null,
      })

      showToast({ type: 'success', message: 'Trip created', description: datesMode === 'vote' ? 'The dates question is live.' : undefined })
      onSuccess?.()
      reset()
      onClose()
      navigate(`/${tripId}`)
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't create the trip", description: (err as Error).message })
    } finally {
      setSaving(false)
    }
  }

  // The guard runs one save at a time: a second tap while the first is running does nothing (the id above covers a retry after it finished or failed)
  const handleSubmit = () => guard.run(editTrip ? handleSaveEdit : handleCreate)

  const updateCandidate = (index: number, patch: Partial<CandidateRange>) => {
    setCandidates((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  }

  const zoneSelect = (
    <Select
      label="Time zone of the trip"
      value={timeZone}
      onChange={(e) => setTimeZone(e.target.value)}
      options={zoneChoices}
      helperText="Answer-by times, reminders and the plan use this clock. Pick the place you are going to."
    />
  )

  const publicToggle = (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--action)]" />
      <span className="text-body text-[var(--text-primary)]">Make this trip publicly visible (anyone with an account can see and ask to join)</span>
    </label>
  )

  if (editTrip) {
    const stageHint = STAGE_CHOICES.find((c) => c.value === status)?.hint
    return (
      <Modal isOpen={isOpen} onClose={handleClose} size="md" title="Edit trip">
        <SheetForm onSubmit={handleSubmit} submitLabel="Save changes" pending={saving} missing={editMissing} autoFocusSingleField={false}>
          <Input id="trip-name" label="Trip name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            <Input id="trip-location" label="Location" value={location} onChange={(e) => setLocation(e.target.value)} required />
          <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <Input id="trip-start" label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              <Input id="trip-end" label="End date" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
          {zoneSelect}
          <Select
            label="Trip stage"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as TripStatus)
              setAckBackwards(false)
            }}
            options={STAGE_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
            helperText={stageHint}
          />
          {backwards && (
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-card bg-[var(--surface-warn-soft)] p-3 text-body text-[var(--text-primary)]">
              <input id="trip-back-ack" type="checkbox" checked={ackBackwards} onChange={(e) => setAckBackwards(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--action)]" />
              <span>The dates already put this trip further along than that. Tick to move it back anyway.</span>
            </label>
          )}
          {publicToggle}
        </SheetForm>
        <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
      </Modal>
    )
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="md" title="Create a new trip">
      <div className="space-y-4">
        <Stepper steps={STEPS} current={step} size="sm" />

        {step === 'basics' && (
          <SheetForm key="basics" onSubmit={goNext} submitLabel="Next" missing={basicsMissing}>
            <Input id="trip-name" label="Trip name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chamonix 2027" required autoFocus />
            <Input id="trip-location" label="Location" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Chamonix, France" required />
          </SheetForm>
        )}

        {step === 'dates' && (
          <SheetForm
            key="dates"
            onSubmit={goNext}
            submitLabel="Next"
            missing={datesMissing}
            autoFocusSingleField={false}
            extraActions={
              <Button type="button" variant="quiet" onClick={() => setStep('basics')} disabled={saving}>
                Back
              </Button>
            }
          >
            <SegmentedControl
              fullWidth
              value={datesMode}
              onChange={setDatesMode}
              options={[
                { value: 'fixed', label: 'We know the dates' },
                { value: 'vote', label: 'Let the group choose' },
              ]}
            />

            {datesMode === 'fixed' ? (
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <Input id="trip-start" label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              <Input id="trip-end" label="End date" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
            ) : (
              <div className="space-y-3">
                <p className="text-body text-[var(--text-secondary)]">
                  Add the date choices — a "{TRIP_DATES_SECTION_TITLE}" question goes up for the group, and you set the final dates from the winner.
                </p>
                {candidates.map((c, i) => (
                  <div key={i} className="flex items-end gap-2">
                    <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                      <Input id={`trip-from-${i}`} label={i === 0 ? 'From' : undefined} aria-label={`From, choice ${i + 1}`} type="date" value={c.start} onChange={(e) => updateCandidate(i, { start: e.target.value })} />
                      <Input id={`trip-to-${i}`} label={i === 0 ? 'To' : undefined} aria-label={`To, choice ${i + 1}`} type="date" value={c.end} onChange={(e) => updateCandidate(i, { end: e.target.value })} />
                    </div>
                    {candidates.length > 2 && (
                      <IconButton icon="close" label={`Remove option ${i + 1}`} onClick={() => setCandidates((prev) => prev.filter((_, idx) => idx !== i))} />
                    )}
                  </div>
                ))}
                {candidates.length < 5 && (
                  <Button variant="quiet" size="sm" leftIcon={<Icon name="add" size={20} />} onClick={() => setCandidates((prev) => [...prev, { start: '', end: '' }])}>
                    Add another option
                  </Button>
                )}
              </div>
            )}

            {zoneSelect}
          </SheetForm>
        )}

        {step === 'extras' && (
          <SheetForm
            key="extras"
            onSubmit={handleSubmit}
            submitLabel="Create trip"
            pending={saving}
            missing={costMissing}
            autoFocusSingleField={false}
            extraActions={
              <Button type="button" variant="quiet" onClick={() => setStep('dates')} disabled={saving}>
                Back
              </Button>
            }
          >
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <Input id="trip-cost" label={ROUGH_COST_LABEL} type="number" min="0" value={estimatedCost} onChange={(e) => setEstimatedCost(e.target.value)} placeholder="e.g. 450" />
              <Select label="Currency" value={costCurrency} onChange={(e) => setCostCurrency(e.target.value)} options={CURRENCY_OPTIONS} />
            </div>
            {publicToggle}
          </SheetForm>
        )}
      </div>

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
