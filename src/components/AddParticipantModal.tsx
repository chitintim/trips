import { useState } from 'react'
import { Modal, Button, Select, Skeleton, useToast } from './ui'
import { useAuth } from '../hooks/useAuth'
import { useTrip, useCurrentUserRow } from '../lib/queries/useTrip'
import { useAddParticipant } from '../lib/queries/useConfirmations'
import { InviteLinkPanel } from '../features/people/components/InviteLinkPanel'
import { firstNameOf, personNames } from '../features/people/lib/personName'
import { useAddablePeople } from '../features/people/lib/useTripInvitations'

interface AddParticipantModalProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  /** Kept for the callers that already pass it; the list of people who can be added now comes from the database. */
  existingParticipantIds?: string[]
  onSuccess: () => void
}

/**
 * "Invite people" (PROD-01 / UX-CODE-04). The main way in is an invite link an organiser can send to a friend who has no account yet;
 * "Add someone who already has an account" is the second way, and lists names only (people the organiser already shares a trip with).
 * The file keeps its old name because the trip page and the People tab already open it.
 */
export function AddParticipantModal({ isOpen, onClose, tripId, onSuccess }: AddParticipantModalProps) {
  const { showToast } = useToast()
  const { user } = useAuth()
  const { data: trip } = useTrip(tripId)
  const { data: me } = useCurrentUserRow(user?.id)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [selectedUserId, setSelectedUserId] = useState('')
  const addParticipant = useAddParticipant(tripId)
  const { data: people, isLoading: peopleLoading, isError: peopleError } = useAddablePeople(tripId, isOpen && pickerOpen)

  const names = personNames((people ?? []).map((p) => ({ ...p, email: null })))
  const options = (people ?? []).map((p) => ({ value: p.id, label: (names.get(p.id) ?? 'Someone') + (p.was_removed ? ' (was on this trip)' : '') }))
  const chosen = selectedUserId || options[0]?.value || ''

  const add = async () => {
    if (!chosen) return
    try {
      await addParticipant.mutateAsync({ userId: chosen })
      showToast({ type: 'success', message: 'Added to the trip' })
      setSelectedUserId('')
      onSuccess()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't add them", description: err instanceof Error ? err.message : undefined })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Invite people" size="md">
      <div className="space-y-6">
        <section className="space-y-2" aria-labelledby="invite-link-heading">
          <h3 id="invite-link-heading" className="text-sm font-semibold text-[var(--text-primary)]">
            Share an invite link
          </h3>
          {isOpen && <InviteLinkPanel tripId={tripId} tripName={trip?.name ?? 'the trip'} inviterName={firstNameOf(me) || null} />}
        </section>

        <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
          {!pickerOpen ? (
            <Button variant="ghost" size="sm" onClick={() => setPickerOpen(true)}>
              Add someone who already has an account
            </Button>
          ) : (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Add someone who already has an account</h3>
              {peopleLoading ? (
                <Skeleton variant="list" lines={2} />
              ) : peopleError ? (
                <p className="text-sm text-[var(--text-secondary)]">We couldn&apos;t load the list. Close this and try again.</p>
              ) : options.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">Nobody else you&apos;ve been on a trip with is free to add. Send them an invite link instead.</p>
              ) : (
                <>
                  <Select label="Who" value={chosen} onChange={(e) => setSelectedUserId(e.target.value)} options={options} disabled={addParticipant.isPending} />
                  <div className="flex justify-end">
                    <Button onClick={add} isLoading={addParticipant.isPending}>
                      Add to the trip
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  )
}
