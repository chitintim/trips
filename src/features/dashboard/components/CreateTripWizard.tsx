import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal, Button, Icon, IconButton, Input, SegmentedControl, Select, SheetForm, Stepper, useToast, ConfirmDiscardSheet, type MissingField } from '../../../components/ui'
import { useCreateTrip, useParticipants, useTrip, useUpdateTrip } from '../../../lib/queries/useTrip'
import { useAddParticipant, useResetConfirmations } from '../../../lib/queries/useConfirmations'
import { useGroupUpdate } from '../../../lib/queries/useGroupUpdate'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { useAuth } from '../../../hooks/useAuth'
import { offerable } from '../../../lib/deletedMember'
import { tripLink } from '../../../lib/share/tripLinks'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet/ShareMessageSheet'
import { confirmationSettingsPatch } from '../../people/lib/settingsPatch'
import { useTripEmails } from '../../../lib/queries/useTripContacts'
import { SEND_THE_LINK } from '../../people/lib/contacts'
import { MoveTripSheet } from '../../organizer/components/MoveTripSheet'
import { movedMessage } from '../../organizer/lib/moveTrip'
import { nameList } from '../../organizer/lib/reminderText'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import { TRIP_DATES_SECTION_TITLE } from '../../today/lib/datePoll'
import { ROUGH_COST_LABEL } from '../../people/lib/roughCost'
import { CURRENCY_LIST } from '../../expenses/lib/currencyList'
import { deviceZone, formatDateRange, formatDay, replyByInstant, todayLocal, tripToday, tripZone } from '../../../lib/time'
import { newClientId, useSubmitGuard } from '../../../lib/submitGuard'
import { basicsBlockedReason, changedTripColumns, datesBlockedReason, movesBackwards, offeredReplyBy, repliesProblem, stageChoiceFor, STAGE_CHOICES, zoneOptions } from '../lib/tripWizard'
import type { TripUpdate } from '../../../types'
import type { Trip, TripStatus } from '../../../types'
import { buildNewTrip } from '../lib/newTrip'
import { canBeMainCurrency, isMainCurrencyRefusal, mainCurrencyRefusal } from '../lib/mainCurrency'
import { useStepFocus } from '../../people/lib/keepFocus'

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
  /**
   * "Plan the next one": a new trip that starts from this finished one. Currency, places, reply settings and place are filled in; name and dates
   * are empty; its people are listed to bring along, nobody ticked. Nothing else is copied.
   */
  fromTrip?: Trip | null
  /** Extra success callback (e.g. a caller-owned refetch/invalidate) on top of the wizard's own cache invalidation. */
  onSuccess?: () => void
}

const STEPS = [
  { key: 'basics', label: 'Trip' },
  { key: 'dates', label: 'Dates' },
  { key: 'extras', label: 'People' },
]

const CURRENCY_OPTIONS = CURRENCY_LIST.filter((c) => canBeMainCurrency(c.code)).slice(0, 12).map((c) => ({ value: c.code, label: `${c.code} — ${c.name}` }))

const zoneOf = (trip: Trip) => (trip as unknown as { time_zone?: string | null }).time_zone ?? ''

/** The parts of a trip the edit form holds. */
const editable = (t: Trip) => ({
  name: t.name,
  location: t.location,
  startDate: t.start_date,
  endDate: t.end_date,
  status: stageChoiceFor(t.status),
  isPublic: t.is_public,
  timeZone: zoneOf(t),
})
type Editable = ReturnType<typeof editable>
const FIELD_WORDS: Record<keyof Editable, string> = { name: 'name', location: 'location', startDate: 'dates', endDate: 'dates', status: 'stage', isPublic: 'who can see it', timeZone: 'time zone' }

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
export function CreateTripWizard({ isOpen, onClose, editTrip = null, fromTrip = null, onSuccess }: CreateTripWizardProps) {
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
  // Only asked for when the trip being copied is kept in a currency a trip cannot be kept in; '' until one is picked.
  const [otherMain, setOtherMain] = useState('')
  const copiedMain = fromTrip?.base_currency || 'GBP'
  const mainRefused = !canBeMainCurrency(copiedMain)
  const mainCurrency = mainRefused ? otherMain : copiedMain
  const [saving, setSaving] = useState(false)
  // Made when the wizard opens and kept across retries (see the header): the trip can only be made once.
  const [clientId, setClientId] = useState(newClientId)
  const [timeZone, setTimeZone] = useState(() => deviceZone())
  const [ackBackwards, setAckBackwards] = useState(false)
  const editTz = editTrip ? zoneOf(editTrip) : ''
  const [askReplies, setAskReplies] = useState(true)
  const [places, setPlaces] = useState('')
  const [replyBy, setReplyBy] = useState('')
  const [bring, setBring] = useState<string[]>([])
  // Editing: the trip as the form was last told it is. A save sends what the person changed from this, never from a newer record they have not seen.
  const [baseline, setBaseline] = useState<Trip | null>(editTrip)
  const [notice, setNotice] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [told, setTold] = useState<string | null>(null)
  const tripQuery = useTrip(editTrip?.id)
  const editPeople = useParticipants(editTrip?.id)
  const reset_ = useResetConfirmations(editTrip?.id ?? '')
  const { emailGroup } = useGroupUpdate(editTrip?.id, 'dates')
  const secrets = useTripSecrets(editTrip?.id)
  const { user } = useAuth()
  const fromPeople = useParticipants(fromTrip?.id)
  // Only says whether the server holds emails back until somebody joins (an organiser of the old trip makes the new one).
  const fromEmails = useTripEmails(isOpen ? fromTrip?.id : undefined)
  const bringable = offerable(fromPeople.data ?? []).filter((p) => p.user_id !== user?.id)
  const addPerson = useAddParticipant(clientId)
  const createdUpdate = useUpdateTrip(clientId)

  const current = { name, location, startDate, endDate, status: stageChoiceFor(status), isPublic, timeZone }
  const isDirty = editTrip
    ? JSON.stringify(current) !== JSON.stringify(editable(baseline ?? editTrip))
    : !!(name || startDate || endDate || candidates.some((c) => c.start || c.end) || estimatedCost || replyBy || bring.length) ||
      location !== (fromTrip?.location ?? '') ||
      places !== (fromTrip?.capacity_limit ? String(fromTrip.capacity_limit) : '') ||
      askReplies !== (fromTrip ? fromTrip.confirmation_enabled === true : true)

  const setters: { [K in keyof Editable]: (v: Editable[K]) => void } = {
    name: setName,
    location: setLocation,
    startDate: setStartDate,
    endDate: setEndDate,
    status: setStatus,
    isPublic: setIsPublic,
    timeZone: setTimeZone,
  }
  /** Somebody else changed the trip: bring the form up to date and say so. Returns true when what they changed includes the dates or the zone. */
  const takeIn = (remote: Trip): boolean => {
    if (!baseline || baseline.id !== remote.id) return false
    const was = editable(baseline)
    const now = editable(remote)
    const moved = (Object.keys(now) as Array<keyof Editable>).filter((k) => now[k] !== was[k])
    if (moved.length === 0) return false
    const lost = moved.filter((k) => current[k] !== was[k] && current[k] !== now[k])
    for (const k of moved) (setters[k] as (v: unknown) => void)(now[k])
    setBaseline(remote)
    setMoving(false)
    const words = [...new Set((lost.length > 0 ? lost : moved).map((k) => FIELD_WORDS[k]))]
    setNotice(
      lost.length > 0
        ? `Somebody else changed the ${words.join(' and ')} just now. The form shows theirs, not what you typed. Check before saving.`
        : `Somebody else changed the ${words.join(' and ')} while this was open. The form is up to date.`
    )
    return moved.some((k) => k === 'startDate' || k === 'endDate' || k === 'timeZone')
  }
  useEffect(() => {
    if (isOpen && editTrip && !saving) takeIn(editTrip)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editTrip?.name, editTrip?.location, editTrip?.start_date, editTrip?.end_date, editTrip?.status, editTrip?.is_public, editTz])
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty && !saving)

  const reset = () => {
    setStep('basics')
    setBaseline(editTrip)
    setNotice(null)
    setMoving(false)
    setBring([])
    setReplyBy('')
    setPlaces(fromTrip?.capacity_limit ? String(fromTrip.capacity_limit) : '')
    setAskReplies(fromTrip ? fromTrip.confirmation_enabled === true : true)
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
      setLocation(fromTrip?.location ?? '')
      setDatesMode('fixed')
      setStartDate('')
      setEndDate('')
      setStatus('gathering_interest')
      setIsPublic(false)
      setTimeZone((fromTrip && zoneOf(fromTrip)) || deviceZone())
    }
    setClientId(newClientId())
    setAckBackwards(false)
    setCandidates([
      { start: '', end: '' },
      { start: '', end: '' },
    ])
    setEstimatedCost('')
    setOtherMain('')
    const costIn = fromTrip?.accommodation_cost_currency || fromTrip?.base_currency || 'GBP'
    setCostCurrency(canBeMainCurrency(costIn) ? costIn : 'GBP')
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

  // Each step's own title or field takes focus once "Next" or "Back" has gone.
  useStepFocus(isOpen ? step : null)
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
  const zones = zoneOptions(new Date(), [timeZone], [editTz, deviceZone()])
  const zoneChoices = editTrip && editTz === '' ? [NOT_SET_ZONE, ...zones] : zones
  const editReason = editTrip ? basicsReason ?? datesReason ?? (backwards && !ackBackwards ? 'Tick the box to move the trip back a stage, or pick a later stage.' : null) : null

  const editMissing: MissingField | null =
    editTrip && editReason ? basicsMissing ?? datesMissing ?? { text: editReason, field: 'trip-back-ack' } : null

  const changedColumns = () =>
    changedTripColumns((baseline ?? editTrip) as unknown as Parameters<typeof changedTripColumns>[0], { name, location, startDate, endDate, status, isPublic, timeZone })

  const replied = () => (editPeople.data ?? []).some((p) => p.active !== false && !['pending', 'cancelled', null, undefined].includes(p.confirmation_status))

  const handleSaveEdit = async () => {
    if (!editTrip || editReason) return
    // Only what the person changed: the stage the daily job moved on, and dates someone else just set, are not written back over.
    const changed = changedColumns()
    if (Object.keys(changed).length === 0) {
      onClose()
      return
    }
    // (with no signal there is nothing to read, and a paused read would never answer: the save itself then says it failed)
    if (navigator.onLine && ('start_date' in changed || 'end_date' in changed || 'time_zone' in changed)) {
      setSaving(true)
      // The screen's copy can be older than another organiser's save: read the trip and the replies again before moving anything.
      const [fresh, people] = await Promise.all([tripQuery.refetch(), editPeople.refetch()])
      setSaving(false)
      if (fresh.data && takeIn(fresh.data as unknown as Trip)) return
      const answered = (people.data ?? []).some((p) => p.active !== false && !['pending', 'cancelled', null, undefined].includes(p.confirmation_status))
      if (answered || replied()) {
        setMoving(true)
        return
      }
    }
    await saveEdit(false)
  }

  const saveEdit = async (askAgain: boolean) => {
    if (!editTrip) return
    const was = baseline ?? editTrip
    const changed = changedColumns()
    const movedDates = moving && ('start_date' in changed || 'end_date' in changed)
    setSaving(true)
    try {
      // the dates may have been changed by somebody else since the warning was shown
      if (moving && navigator.onLine) {
        const fresh = await tripQuery.refetch()
        if (fresh.data && takeIn(fresh.data as unknown as Trip)) return
      }
      await updateTrip.mutateAsync(changed as TripUpdate)
      if (askAgain) {
        try {
          await reset_.mutateAsync({})
        } catch {
          showToast({ type: 'error', message: "Saved. Couldn't ask everyone to reply again.", description: 'Use Reset replies on People.' })
        }
      }
      showToast({ type: 'success', message: 'Trip updated' })
      if (movedDates) setTold(movedMessage(name.trim(), { start: startDate, end: endDate }, { start: was.start_date, end: was.end_date }, tripLink(editTrip.id)))
      setMoving(false)
      onSuccess?.()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't update the trip", description: isMainCurrencyRefusal(err) ? mainCurrencyRefusal(editTrip.base_currency) : (err as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const keepOld = () => {
    const was = editable(baseline ?? editTrip!)
    setStartDate(was.startDate)
    setEndDate(was.endDate)
    setTimeZone(was.timeZone)
    setMoving(false)
  }

  const costMissing: MissingField | null = Number(estimatedCost) < 0 ? { text: 'The rough cost can’t be negative.', field: 'trip-cost' } : null
  const firstDay = datesMode === 'vote' ? (completeCandidates.map((c) => c.start).sort()[0] ?? '') : startDate
  const offer = offeredReplyBy(todayLocal(), firstDay)
  const mainMissing: MissingField | null = mainCurrency ? null : { text: 'Pick the main currency.', field: 'trip-main-currency' }
  const createMissing: MissingField | null = mainMissing ?? (askReplies ? repliesProblem(places, replyBy, todayLocal()) : null) ?? costMissing

  const handleCreate = async () => {
    if (!canLeaveBasics || !canLeaveDates || createMissing) return
    setSaving(true)
    try {
      // ONE call: the trip, its organiser and (for "let the group choose") the dates question with its options. Sent again with the same id, it is the same trip.
      const tripId = await createTrip.mutateAsync({
        clientId,
        ...buildNewTrip({ name, location, datesMode, startDate, endDate, candidates: completeCandidates, estimatedCost, costCurrency, isPublic: false, timeZone }, formatDateRange),
      })

      // The create call takes neither replies nor the trip's currency: a second save. If it fails the trip still exists.
      const patch = {
        ...(askReplies
          ? confirmationSettingsPatch({
              confirmationEnabled: true,
              confirmationMessage: '',
              fullCostLink: '',
              capacityLimit: places,
              confirmationDeadlineIso: replyBy ? replyByInstant(replyBy, tripZone({ time_zone: timeZone })) : undefined,
              roughCost: Number(estimatedCost) || 0,
              currency: costCurrency,
            })
          : {}),
        ...(mainCurrency !== 'GBP' ? { base_currency: mainCurrency } : {}),
      }
      let saved = true
      let refused = false
      if (Object.keys(patch).length > 0) {
        try {
          await createdUpdate.mutateAsync(patch as TripUpdate)
        } catch (err) {
          saved = false
          refused = isMainCurrencyRefusal(err)
        }
      }

      const failed: string[] = []
      for (const person of bringable.filter((p) => bring.includes(p.user_id))) {
        try {
          await addPerson.mutateAsync({ userId: person.user_id })
        } catch {
          failed.push(person.user?.full_name || 'somebody')
        }
      }

      if (refused) showToast({ type: 'error', message: 'Trip created.', description: mainCurrencyRefusal(mainCurrency) })
      else if (!saved) showToast({ type: 'error', message: askReplies ? "Trip created. Replies aren't switched on yet." : "Trip created. Its currency couldn't be set." })
      else showToast({ type: 'success', message: 'Trip created', description: [datesMode === 'vote' ? 'The dates question is live.' : null, fromEmails.available && bring.length > failed.length ? SEND_THE_LINK : null].filter(Boolean).join(' ') || undefined })
      if (failed.length > 0) showToast({ type: 'error', message: `Couldn't add ${nameList(failed)}.`, description: 'Add them from People.' })
      onSuccess?.()
      reset()
      onClose()
      navigate(`/${tripId}`)
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't create the trip", description: isMainCurrencyRefusal(err) ? mainCurrencyRefusal(mainCurrency) : (err as Error).message })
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

  // Outside the form: the form closes on save, the message to the group stays.
  const tellGroup = told && (
    <ShareMessageSheet secrets={secrets} title="Tell the group" message={told} emailGroup={emailGroup} onClose={() => setTold(null)} />
  )

  if (editTrip) {
    const stageHint = STAGE_CHOICES.find((c) => c.value === status)?.hint
    return (
      <>
      <Modal isOpen={isOpen} onClose={handleClose} size="md" title="Edit trip">
        <SheetForm onSubmit={handleSubmit} submitLabel="Save changes" pending={saving && !moving} missing={editMissing} autoFocusSingleField={false}>
          {notice && (
            <p role="alert" className="rounded-control bg-[var(--surface-warn-soft)] p-3 text-body text-[var(--text-primary)]">
              {notice}
            </p>
          )}
          <Input id="trip-name" label="Trip name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            <Input id="trip-location" label="Location" value={location} onChange={(e) => setLocation(e.target.value)} required />
          <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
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
        {moving && (
          <MoveTripSheet
            trip={editTrip}
            was={{ start: (baseline ?? editTrip).start_date, end: (baseline ?? editTrip).end_date }}
            next={{ start: startDate, end: endDate }}
            zone={timeZone}
            pending={saving}
            onMove={(askAgain) => void guard.run(() => saveEdit(askAgain))}
            onKeep={keepOld}
          />
        )}
      </Modal>
      {tellGroup}
      </>
    )
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="md" title={fromTrip ? 'Plan the next one' : 'Create a new trip'}>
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
              <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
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
                    <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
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
            missing={createMissing}
            autoFocusSingleField={false}
            extraActions={
              <Button type="button" variant="quiet" onClick={() => setStep('dates')} disabled={saving}>
                Back
              </Button>
            }
          >
            {mainRefused && (
              <div className="space-y-2">
                <p className="text-body text-[var(--text-primary)]">{mainCurrencyRefusal(copiedMain)}</p>
                <Select
                  id="trip-main-currency"
                  label="Main currency"
                  value={otherMain}
                  onChange={(e) => setOtherMain(e.target.value)}
                  options={[{ value: '', label: 'Choose one' }, ...CURRENCY_OPTIONS]}
                />
              </div>
            )}
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={askReplies} onChange={(e) => setAskReplies(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--action)]" />
              <span className="text-body text-[var(--text-primary)]">Ask people if they&apos;re coming</span>
            </label>
            {askReplies && (
              <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-start gap-3">
                <Input id="trip-places" label="Places (optional)" type="number" min="1" inputMode="numeric" value={places} onChange={(e) => setPlaces(e.target.value)} placeholder="e.g. 8" />
                <div className="space-y-2">
                  <Input id="trip-reply-by" label="Reply by (optional)" type="date" value={replyBy} onChange={(e) => setReplyBy(e.target.value)} />
                  {!replyBy && offer && (
                    <Button type="button" variant="quiet" size="sm" onClick={() => setReplyBy(offer)}>
                      Use {formatDay(offer)}, in two weeks
                    </Button>
                  )}
                </div>
              </div>
            )}
            <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
              <Input id="trip-cost" label={ROUGH_COST_LABEL} type="number" min="0" value={estimatedCost} onChange={(e) => setEstimatedCost(e.target.value)} placeholder="e.g. 450" />
              <Select label="Currency" value={costCurrency} onChange={(e) => setCostCurrency(e.target.value)} options={CURRENCY_OPTIONS} />
            </div>
            {fromTrip && bringable.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-meta font-medium text-[var(--text-muted)]">Bring people from {fromTrip.name}</legend>
                {bringable.map((p) => (
                  <label key={p.user_id} className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={bring.includes(p.user_id)}
                      onChange={(e) => setBring((ids) => (e.target.checked ? [...ids, p.user_id] : ids.filter((id) => id !== p.user_id)))}
                      className="h-6 w-6 shrink-0 accent-[var(--action)]"
                    />
                    <span className="min-w-0 break-words text-body text-[var(--text-primary)]">{p.user?.full_name || 'Someone'}</span>
                  </label>
                ))}
              </fieldset>
            )}
          </SheetForm>
        )}
      </div>

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
