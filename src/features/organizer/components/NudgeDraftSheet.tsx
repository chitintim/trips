// one-primary: Share is filled where the phone can share, Copy where it cannot; "Send another" is a step of its own
import { writtenForPeople } from '../../../lib/errors/friendlyError'
import { useEffect, useState } from 'react'
import { Button, ButtonStack, ConfirmDiscardSheet, Modal, SheetFooter, Skeleton, TextArea, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useActivityFeed } from '../../../lib/queries/useActivityFeed'
import { useAllParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { canShare, shareText } from '../../../lib/share/share'
import { copyText } from '../../../lib/share/copyText'
import { todayLocal, useTripToday } from '../../../lib/time'
import { requestNudgeDraft, NudgeQuotaError } from '../lib/nudgeClient'
import { useTripActivityLog } from '../lib/activity'
import { reminderMessage } from '../lib/reminderText'
import { useReceiptNames } from '../lib/useReceiptNames'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { tripLink } from '../../../lib/share/tripLinks'
import { remindedToday } from '../lib/reminded'
import { zoneOfTrip } from '../lib/tripClock'
import type { Blocker } from '../lib/blockers'
import { useStepFocus } from '../../people/lib/keepFocus'

export interface NudgeDraftSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  targetUserId: string
  targetName: string
  blocker: Blocker
  /** Everything this message is about, for one message about all of it; `blocker` is then the first. An empty list: they have nothing left to do. */
  blockers?: ReadonlyArray<Blocker>
  /** How many things this person has left in all, where that is known. */
  total?: number
}

/** The server's own plain sentence when it sent one (a person who has already voted, a daily limit...); otherwise a general one. */
function draftFailureReason(err: unknown): string {
  const m = err instanceof Error ? err.message.trim() : ''
  const ours = m.length <= 200 && writtenForPeople(m) && !/HTTP \d{3}|Failed to fetch|NetworkError|Not authenticated|Load failed/i.test(m)
  return ours ? (/[.!?]$/.test(m) ? m : `${m}.`) : 'We couldn’t suggest other words.'
}

/**
 * One reminder a person sends to a friend, in their own chat app: written from the friend's open things, changed as they like, then shared or copied.
 * Nothing is sent by the app. A second one on the same day asks first. Mounted only while open.
 */
export function NudgeDraftSheet(props: NudgeDraftSheetProps) {
  return props.isOpen ? <Reminder key={`${props.targetUserId}:${props.blocker.kind}:${props.blocker.entityId ?? ''}`} {...props} /> : null
}

function Reminder({ onClose, tripId, targetUserId, targetName, blocker, blockers, total }: NudgeDraftSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const logActivity = useTripActivityLog(tripId)
  const { data: trip } = useTrip(tripId)
  const { data: everyone } = useAllParticipants(tripId)
  const feed = useActivityFeed(tripId)
  const today = useTripToday(trip)
  const secrets = useTripSecrets(tripId)
  const receiptNames = useReceiptNames(tripId)
  const firstName = targetName.split(' ')[0]
  const items = blockers ?? [blocker]
  const nothingLeft = items.length === 0
  const template =
    trip && !nothingLeft ? reminderMessage(items, { firstName, tripName: trip.name, tripId, today, zone: zoneOfTrip(trip), secrets, receiptNames, onlyThing: total === 1 }) : null

  // null: still following the template. What was first written is kept, to say so when their list changes under it.
  const [edited, setEdited] = useState<string | null>(null)
  const [first, setFirst] = useState<string | null>(null)
  if (first === null && template) setFirst(template)
  const message = edited ?? template ?? first ?? ''

  // Another organiser may have reminded them since this page was read.
  const { refetch } = feed
  useEffect(() => {
    void refetch()
  }, [refetch])
  const reminded = remindedToday(feed.data ?? [], todayLocal()).get(targetUserId)
  const who = !reminded ? null : reminded.by === user?.id ? 'You' : (everyone?.find((p) => p.user_id === reminded.by)?.user?.full_name?.split(' ')[0] ?? 'Somebody')
  // Asked once, about what was so when the sheet opened.
  const [gate, setGate] = useState<'ask' | 'go' | null>(null)
  if (gate === null && !feed.isPending) setGate(reminded ? 'ask' : 'go')
  useStepFocus(gate)

  const [suggesting, setSuggesting] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const kind = items.length === 1 ? items[0].nudgeType : null

  const { confirmClose, guardProps } = useUnsavedChangesGuard(edited !== null && edited !== template)

  const suggest = async () => {
    if (!kind) return
    setSuggesting(true)
    setNote(null)
    try {
      const draft = await requestNudgeDraft({ trip_id: tripId, target_user_id: targetUserId, blocker_type: kind, blocker_entity_id: items[0].entityId })
      // Whatever the suggestion did with the address, the message ends with the trip's plain link, alone.
      const words = draft.message.replace(/\s*https?:\/\/\S+/g, '').trim()
      setEdited(`${words}\n${tripLink(tripId)}`)
    } catch (err) {
      setNote(err instanceof NudgeQuotaError ? 'Today’s limit for suggested words is reached. The message here still works.' : `${draftFailureReason(err)} The message here still works.`)
    } finally {
      setSuggesting(false)
    }
  }

  const sent = () => {
    logActivity({
      verb: 'nudge_drafted',
      entity: { type: 'user', id: targetUserId, label: targetName },
      metadata: { blocker_kind: blocker.kind, entity_id: blocker.entityId ?? null },
    })
    onClose()
  }
  const copy = async () => {
    if (!(await copyText(message.trim()))) return showToast({ type: 'error', message: "Couldn't copy it", description: 'Select the message and copy it.' })
    showToast({ type: 'success', message: 'Copied. Paste it into your chat.' })
    sent()
  }
  const share = async () => {
    const how = await shareText(message.trim())
    if (how === 'dismissed') return
    if (how === 'failed') return showToast({ type: 'error', message: "Couldn't share it", description: 'Select the message and copy it.' })
    if (how === 'copied') showToast({ type: 'success', message: 'Copied. Paste it into your chat.' })
    sent()
  }

  if (gate === 'ask') {
    return (
      <Modal isOpen onClose={onClose} title={`Remind ${targetName}`} size="sm">
        <p className="text-body text-[var(--text-primary)]">
          {who === 'You' ? `You reminded ${firstName} today.` : `${who ?? 'Somebody'} reminded ${firstName} today.`} Send another?
        </p>
        <SheetFooter>
          <ButtonStack>
            <Button fullWidth onClick={() => setGate('go')}>
              Send another
            </Button>
            <Button fullWidth variant="quiet" onClick={onClose}>
              Not now
            </Button>
          </ButtonStack>
        </SheetFooter>
      </Modal>
    )
  }

  const sharing = canShare()
  const changed = !!first && !!template && template !== first
  const missing = message.trim() ? null : { text: 'Write a message.', field: 'nudge-message' }

  return (
    <Modal isOpen onClose={() => confirmClose(onClose)} size="md" title={`Remind ${targetName}`}>
      {!trip ? (
        <Skeleton variant="list" lines={4} />
      ) : nothingLeft ? (
        <p className="py-4 text-body text-[var(--text-primary)]">{firstName} has nothing left to do.</p>
      ) : (
        <div className="space-y-4">
          {/* Always here, so that what arrives in it is read out. */}
          <div role="status" className="space-y-1 text-meta text-[var(--text-warn)] empty:hidden">
            {reminded && who !== 'You' && <p>{`${who} reminded ${firstName} today.`}</p>}
            {changed && <p>{edited === null ? `${firstName}’s list has just changed. The message is up to date.` : `${firstName}’s list has changed since you wrote this.`}</p>}
          </div>
          <TextArea id="nudge-message" label="Message" value={message} onChange={(e) => setEdited(e.target.value)} rows={8} helperText="Change anything you like. You send it yourself." />
          {note && <p className="text-meta text-[var(--text-muted)]">{note}</p>}
          {kind && (
            <Button variant="quiet" size="sm" isLoading={suggesting} onClick={suggest}>
              Suggest other words
            </Button>
          )}
        </div>
      )}
      {trip && !nothingLeft && (
        <SheetFooter>
          <ButtonStack>
            <Button fullWidth missing={missing} onClick={sharing ? share : copy}>
              {sharing ? 'Share' : 'Copy message'}
            </Button>
            {sharing && (
              <Button fullWidth variant="secondary" disabled={!!missing} onClick={copy}>
                Copy message
              </Button>
            )}
          </ButtonStack>
        </SheetFooter>
      )}
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
