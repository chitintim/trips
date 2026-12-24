import { datesUndecided } from '../../../lib/tripDates'
import { tripZone } from '../../../lib/time'
import { offerable } from '../../../lib/deletedMember'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal, Button, Icon, SheetForm, useToast, ConfirmDiscardSheet, type MissingField } from '../../../components/ui'
import { useFormDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants } from '../../../lib/queries/useTrip'
import { PlacePicker } from '../../places'
import { PasteALinkSheet } from '../../decisions/components/PasteALinkSheet'
import { pricingFromDraft } from '../../decisions/lib/optionPricingForm'
import {
  INTENT_TILES,
  applyTemplate,
  emptyHappening,
  emptyIdea,
  emptyQuestion,
  validateHappening,
  validateIdea,
  validateQuestion,
  questionProblemField,
  viewLink,
  type AddIntent,
  type HappeningValues,
  type IdeaValues,
  type QuestionValues,
} from '../lib/addFlow'
import { useAddToPlanSave, useAddIntents } from '../lib/useAddToPlanSave'
import { validateSuggestion } from '../../decisions/lib/suggestOption'
import { IntentChooser } from './add/IntentChooser'
import { HappeningForm } from './add/HappeningForm'
import { QuestionForm } from './add/QuestionForm'
import { IdeaForm } from './add/IdeaForm'
import type { Trip } from '../../../types'
import type { Tables } from '../../../types/database.types'
import type { OptionDraft } from '../../../shared/contracts'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

interface AddFormState {
  intent: AddIntent | null
  happening: HappeningValues
  question: QuestionValues
  idea: IdeaValues
}

function seedState(baseCurrency: string, defaultDate: string, defaultIsVote: boolean): AddFormState {
  return {
    intent: defaultIsVote ? 'question' : null,
    happening: emptyHappening(defaultDate, baseCurrency),
    question: emptyQuestion(baseCurrency),
    idea: emptyIdea(),
  }
}

export interface AddToPlanSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  /** Pre-fill the day (e.g. tapping "+" on a specific day header). */
  defaultDate?: string
  /**
   * Skip the first screen and open on "A question for the group" (the organiser "Set up" to-do and the
   * `add-to-plan` deep link with `asQuestion`).
   */
  defaultIsVote?: boolean
  /** Opened from the bottom bar's Add sheet, which already asked what: go straight to that form. */
  initialIntent?: AddIntent
}

/**
 * Add: three intents (proposal 5.5). A first screen of plain choices; each form needs at most two
 * fields to save and keeps everything else behind "More options". Organisers get all three; members who are
 * coming get their own "just me" plan and an idea. Nobody is shown a form the server will refuse.
 */
export function AddToPlanSheet({ isOpen, onClose, trip, defaultDate, defaultIsVote = false, initialIntent }: AddToPlanSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const tripId = trip.id
  const baseCurrency = trip.base_currency || 'GBP'
  // People who are coming but cannot run the trip get their own plan ("just me", through save_my_plan_item)
  // and "An idea" (through the suggest RPC); never a question or a plan for the group.
  const { intents, isMember, canSuggestIdea, isLoading: permsLoading } = useAddIntents(trip)
  const ideaOnly = isMember && canSuggestIdea
  const { data: participants } = useParticipants(tripId)
  const save = useAddToPlanSave(tripId, user?.id, ideaOnly, isMember, tripZone(trip))

  const seed = seedState(baseCurrency, defaultDate || trip.start_date, defaultIsVote)
  const { values, setValues, clearDraft } = useFormDraft<AddFormState>(`add-to-plan:v2:${tripId}`, seed)

  const [placePickerOpen, setPlacePickerOpen] = useState(false)
  const [pickedPlace, setPickedPlace] = useState<Tables<'places'> | null>(null)
  const [pasteUrl, setPasteUrl] = useState<string | null>(null)

  // Each open starts clean (a restored draft is the intended exception); a "set up the first question"
  // open always lands on the question form.
  useEffect(() => {
    if (!isOpen) return
    setPickedPlace(null)
    if (initialIntent) setValues((prev) => ({ ...prev, intent: initialIntent }))
    if (defaultIsVote) setValues((prev) => ({ ...prev, intent: 'question' }))
    // A day's "+" (or "Add something before the trip") must win over a restored draft's day, and it opens the chooser (what do you want to add to that
    // day?), not whatever form an earlier draft was left on, which used to be "A question for the group".
    if (defaultDate) setValues((prev) => ({ ...prev, intent: defaultIsVote ? 'question' : null, happening: { ...prev.happening, day: defaultDate } }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultIsVote, defaultDate, initialIntent])

  const isDirty = JSON.stringify({ ...values, intent: null }) !== JSON.stringify({ ...seed, intent: null })
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const intent = values.intent && intents.includes(values.intent) ? values.intent : isMember && intents.length === 1 ? intents[0] : null
  const tile = INTENT_TILES.find((t) => t.intent === intent) ?? null

  const patch = <K extends 'happening' | 'question' | 'idea'>(key: K, p: Partial<AddFormState[K]>) =>
    setValues((prev) => ({ ...prev, [key]: { ...prev[key], ...p } }))

  const attendees = offerable(participants || [])
    .filter((p) => p.active)
    .map((p) => ({ id: p.user_id, name: p.user?.full_name || 'Someone' }))

  // ---- Paste a link: pull title / price, review, then drop into the current form -----------------
  const handleApprovedFromLink = (draft: OptionDraft) => {
    const link = pasteUrl
    setPasteUrl(null)
    setValues((prev) => {
      const title = draft.title || ''
      if (prev.intent === 'happening') {
        const cost = draft.price != null && draft.price > 0
        return {
          ...prev,
          happening: {
            ...prev.happening,
            title,
            notes: prev.happening.notes || link || '',
            ...(cost
              ? { costAmount: String(draft.price), costCurrency: draft.currency || prev.happening.costCurrency, costBasis: draft.price_type === 'total_split' ? ('total_split' as const) : ('each' as const) }
              : {}),
          },
        }
      }
      if (prev.intent === 'question') {
        // The link is one of the answers, so it joins the options. The title field held the address, so it empties.
        const q = prev.question
        const lines = q.optionsText.trim() ? q.optionsText.replace(/\s+$/, '') + '\n' : ''
        const priced = pricingFromDraft(draft, q.basis)
        return {
          ...prev,
          question: {
            ...q,
            title: '',
            optionsText: title ? `${lines}${title}` : q.optionsText,
            prices: title && priced.price ? { ...q.prices, [title.toLowerCase()]: priced.price } : q.prices,
            basis: priced.price ? priced.basis : q.basis,
            currency: priced.price && draft.currency ? draft.currency : q.currency,
          },
        }
      }
      return { ...prev, idea: { title, link: link || prev.idea.link } }
    })
  }

  const finish = (message: string, target: { type: 'question' | 'item'; id: string }) => {
    showToast({ type: 'success', message, action: { label: 'View', onClick: () => navigate(viewLink(tripId, target)) } })
    clearDraft()
    setValues(seed)
    setPickedPlace(null)
    onClose()
  }

  const handleSave = async () => {
    if (!intent) return
    const fail = (message: string) => showToast({ type: 'error', message })
    try {
      if (intent === 'happening') {
        const err = validateHappening(values.happening)
        if (err) return fail(err)
        const row = await save.happening.mutateAsync(values.happening)
        finish('Added to the plan', { type: 'item', id: row.id })
      } else if (intent === 'question') {
        const err = validateQuestion(values.question)
        if (err) return fail(err)
        const row = await save.question.mutateAsync(values.question)
        finish('Question added', { type: 'question', id: row.id })
      } else {
        const err = ideaOnly ? validateSuggestion(values.idea) : validateIdea(values.idea)
        if (err) return fail(err)
        const row = await save.idea.mutateAsync(values.idea)
        finish('Idea added', { type: 'question', id: row.questionId })
      }
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save this", description: friendlyMessage(err) })
    }
  }

  // What still has to be filled in: the pinned button says it and moves there.
  const problem =
    intent === 'happening'
      ? validateHappening(values.happening)
      : intent === 'question'
        ? validateQuestion(values.question)
        : intent === 'idea'
          ? ideaOnly
            ? validateSuggestion(values.idea)
            : validateIdea(values.idea)
          : null
  const field =
    intent === 'happening'
      ? !values.happening.title.trim()
        ? 'add-what'
        : !values.happening.day
          ? 'add-day'
          : 'add-cost'
      : intent === 'question'
        ? (questionProblemField(values.question) ?? 'add-question')
        : !values.idea.title.trim()
          ? 'add-idea'
          : 'add-idea-link'
  const missing: MissingField | null = problem ? { text: problem, field } : null

  // Never render a form the server would reject.
  if (permsLoading || intents.length === 0) return null

  return (
    <>
      <Modal isOpen={isOpen} onClose={handleClose} size="lg" title={tile ? tile.title : 'Add'}>
        {!intent && <IntentChooser intents={intents} memberHappening={isMember} onChoose={(i) => setValues((prev) => ({ ...prev, intent: i }))} />}

        {intent && (
          <SheetForm onSubmit={handleSave} submitLabel={tile?.saveLabel ?? 'Save'} pending={save.isSaving} missing={missing} autoFocusSingleField={false}>
            {!initialIntent && intents.length > 1 && (
              <Button variant="quiet" size="sm" leftIcon={<Icon name="back" size={20} />} onClick={() => setValues((prev) => ({ ...prev, intent: null }))} disabled={save.isSaving}>
                Back
              </Button>
            )}
            {intent === 'happening' && (
              <HappeningForm
                values={values.happening}
                onChange={(p) => patch('happening', p)}
                pickedPlace={pickedPlace}
                onPickPlace={() => setPlacePickerOpen(true)}
                onClearPlace={() => {
                  setPickedPlace(null)
                  patch('happening', { placeId: null, placeName: null })
                }}
                attendees={attendees}
                onPullLink={setPasteUrl}
                tripStart={datesUndecided(trip) ? '' : trip.start_date}
                tripEnd={trip.end_date}
                justMe={isMember}
                selfId={isMember ? undefined : user?.id}
              />
            )}
            {intent === 'question' && (
              <QuestionForm
                zone={tripZone(trip)}
                values={values.question}
                onChange={(p) => patch('question', p)}
                onTemplate={(title) => setValues((prev) => ({ ...prev, question: applyTemplate(prev.question, title) }))}
                onPullLink={setPasteUrl}
              />
            )}
            {intent === 'idea' && <IdeaForm values={values.idea} onChange={(p) => patch('idea', p)} onPullLink={setPasteUrl} />}
          </SheetForm>
        )}

        <PlacePicker
          isOpen={placePickerOpen}
          onClose={() => setPlacePickerOpen(false)}
          tripId={tripId}
          title="Where is this?"
          onPicked={(place) => {
            setPickedPlace(place)
            patch('happening', { placeId: place.id, placeName: place.name })
            setPlacePickerOpen(false)
          }}
        />

        <ConfirmDiscardSheet
          isOpen={guardProps.showConfirm}
          onKeep={guardProps.onKeep}
          onDiscard={() => {
            clearDraft()
            setValues(seed)
            guardProps.onDiscard()
          }}
        />
      </Modal>

      <PasteALinkSheet
        isOpen={pasteUrl != null}
        onClose={() => setPasteUrl(null)}
        tripId={tripId}
        initialUrl={pasteUrl ?? undefined}
        onApproved={handleApprovedFromLink}
      />
    </>
  )
}
