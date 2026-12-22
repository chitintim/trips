import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { rsvpButtonLabel } from '../lib/rsvpButtonLabel'
import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { Card, Button, CapacityProgressBar, Deadline, Tabs, Skeleton, EmptyState } from '../../../components/ui'
import { ErrorState } from '../../../components/ui/illustrations'
import { useTrip, useParticipants } from '../../../lib/queries/useTrip'
import { useTimeline } from '../../../lib/queries/useTimeline'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { isConfirmationEnabled } from '../../../lib/tripStatus'
import { ParticipantList } from './ParticipantList'
import { DependencyGraph } from './DependencyGraph'
import { WaitlistPanel } from './WaitlistPanel'
import { StatusModal } from './StatusModal'
import { ConfirmationSettingsSheet } from './ConfirmationSettingsSheet'
import { ManageParticipantSheet } from './ManageParticipantSheet'
import { AddParticipantModal } from '../../../components/AddParticipantModal'
import { isOwnTravelRow } from '../lib/myTravel'
import { getMyTravelEvents, getMyExtraTravelLegs, travelEventFlightRef, travelEventAirportCode, travelLegSummary } from '../lib/travelDetails'
import { formatTime } from '../../timeline'
import { formatDateShort } from '../../../lib/time'
import { RsvpStandingNotice } from './RsvpStandingNotice'
import { ReminderEmailsCard, type ReminderRow } from './ReminderEmailsCard'
import { useRsvpStandings } from '../lib/useRsvpStanding'
import { replyByEnd } from '../lib/replyBy'
import { notSureSummary, standingReplacesAnswerButton, stillInvitedCount } from '../lib/peopleSummary'
import type { RsvpAnswer } from '../lib/rsvpAnswers'

interface PeopleTabProps {
  tripId: string
  /** Opens the one travel sheet that TripDetail renders (the same one the ?open=travel-details link uses). */
  onOpenTravel: () => void
}

/**
 * Trip "People" tab: rebuilt participant list (status-grouped), capacity +
 * deadline, dependency graph, waitlist lifecycle, and the organizer
 * confirmation-settings sheet. This is the Component exported from
 * src/features/people/index.ts for the coordinator to wire into
 * TripDetail's tab config.
 *
 * Every RSVP/confirmation-status affordance below is gated on
 * trip.confirmation_enabled (via isConfirmationEnabled) -- when a trip
 * doesn't use confirmation tracking, this tab still needs to be fully
 * useful: a plain participant list, the self-service travel-details card,
 * and the Checklist tab all stay regardless.
 */
export function PeopleTab({ tripId, onOpenTravel }: PeopleTabProps) {
  const { user } = useAuth()
  const { data: trip, isLoading: tripLoading, isError: tripError, refetch: refetchTrip } = useTrip(tripId)
  const {
    data: participants,
    isLoading: participantsLoading,
    isError: participantsError,
    refetch: refetchParticipants,
  } = useParticipants(tripId)

  const { data: timelineEvents = [] } = useTimeline(tripId)

  const [statusModalParticipant, setStatusModalParticipant] = useState<ParticipantWithUser | null>(null)
  const [statusPreset, setStatusPreset] = useState<RsvpAnswer | undefined>(undefined)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [addParticipantOpen, setAddParticipantOpen] = useState(false)
  const [manageParticipant, setManageParticipant] = useState<ParticipantWithUser | null>(null)
  const [view, setView] = useState<'list' | 'graph' | 'waitlist'>('list')

  const myTravel = useMemo(() => getMyTravelEvents(timelineEvents, user?.id), [timelineEvents, user?.id])
  const myExtraCount = useMemo(() => {
    const extra = getMyExtraTravelLegs(timelineEvents, user?.id)
    return extra.before.length + extra.after.length
  }, [timelineEvents, user?.id])
  const sharedTravel = !!user?.id && [myTravel.arrival, myTravel.departure].some((e) => e && !isOwnTravelRow(e, user.id))
  const hasAnyTravel = !!(myTravel.arrival || myTravel.departure) || myExtraCount > 0

  const myParticipant = useMemo(
    () => participants?.find((p) => p.user_id === user?.id) ?? null,
    [participants, user?.id]
  )
  // One rule for "can run this trip" (organiser / creator / site admin).
  const { canManageTrip: isOrganizer } = useTripPermissions(trip)
  const confirmationEnabled = isConfirmationEnabled(trip)
  const readOnly = !!tripWriteState(trip).readOnly
  const standings = useRsvpStandings(trip, participants)
  const myStanding = user?.id ? (standings.get(user.id) ?? null) : null
  const openStatus = (p: ParticipantWithUser, answer?: RsvpAnswer) => {
    setStatusPreset(answer)
    setStatusModalParticipant(p)
  }

  const counts = useMemo(() => {
    const list = participants || []
    return {
      confirmed: list.filter((p) => p.confirmation_status === 'confirmed').length,
      conditional: list.filter((p) => p.confirmation_status === 'conditional').length,
      interested: list.filter((p) => p.confirmation_status === 'interested').length,
      waitlist: list.filter((p) => p.confirmation_status === 'waitlist').length,
    }
  }, [participants])

  // The Dependencies / Waitlist tabs exist only while reply tracking is on, and only for people who can use them (PLN-19): organisers always; everyone else only when there is
  // something to see (someone waiting on someone else; a waitlist to be on).
  const showGraphTab = confirmationEnabled && (isOrganizer || counts.conditional > 0)
  const showWaitlistTab = confirmationEnabled && (isOrganizer || counts.waitlist > 0)
  // If a tab goes away while someone has it open, fall back to the always-available List tab rather than stranding them.
  useEffect(() => {
    if ((view === 'graph' && !showGraphTab) || (view === 'waitlist' && !showWaitlistTab)) setView('list')
  }, [showGraphTab, showWaitlistTab, view])

  if (tripLoading || participantsLoading) {
    return (
      <div className="p-4 space-y-4">
        <Skeleton variant="card" height={120} />
        <Skeleton variant="list" lines={5} />
      </div>
    )
  }

  if (tripError || participantsError || !trip) {
    return (
      <div className="p-4">
        <EmptyState
          icon={<ErrorState className="w-20 h-20 text-danger-500" />}
          title="Couldn't load this trip's people"
          description="Couldn't load the roster. Check your connection and try again."
          action={
            <Button
              variant="primary"
              onClick={() => {
                refetchTrip()
                refetchParticipants()
              }}
            >
              Try again
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="p-4 space-y-5 max-w-2xl mx-auto">
      {confirmationEnabled ? (
        <Card>
          <Card.Content className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">Who's coming</h2>
                <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                  {counts.confirmed} going
                  {counts.interested + counts.conditional > 0 && ` · ${notSureSummary(counts.interested + counts.conditional, standings)}`}
                  {counts.waitlist > 0 && ` · ${counts.waitlist} on the waitlist`}
                </p>
              </div>
              {isOrganizer && (
                <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                  <Button variant="outline" size="sm" onClick={() => setAddParticipantOpen(true)}>
                    Invite
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
                    Settings
                  </Button>
                </div>
              )}
            </div>

            <CapacityProgressBar
              confirmedCount={counts.confirmed}
              capacityLimit={trip.capacity_limit}
              interestedCount={counts.interested}
              conditionalCount={counts.conditional}
              waitlistCount={counts.waitlist}
              invitedCount={stillInvitedCount(participants ?? [])}
            />

            {trip.confirmation_deadline && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-[var(--text-secondary)]">Reply by</span>
                <Deadline date={replyByEnd(trip.confirmation_deadline, trip) ?? trip.confirmation_deadline} kind="deadline" size="sm" />
              </div>
            )}

            {!readOnly && myParticipant && myStanding && (
              <RsvpStandingNotice standing={myStanding} tripName={trip.name} onAnswer={(a) => openStatus(myParticipant, a)} />
            )}

            {!readOnly && myParticipant && !(myStanding && standingReplacesAnswerButton(myStanding)) && (
              <Button fullWidth onClick={() => openStatus(myParticipant)}>
                {rsvpButtonLabel(myParticipant.confirmation_status)}
              </Button>
            )}
          </Card.Content>
        </Card>
      ) : (
        isOrganizer && (
          <Card>
            <Card.Content className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">Participants</h2>
                <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                  {(participants || []).length} {(participants || []).length === 1 ? 'person' : 'people'} on this trip
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                <Button variant="outline" size="sm" onClick={() => setAddParticipantOpen(true)}>
                  Invite
                </Button>
                <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
                  Settings
                </Button>
              </div>
            </Card.Content>
          </Card>
        )
      )}

      {myParticipant && !readOnly && <ReminderEmailsCard tripId={tripId} me={myParticipant as unknown as ReminderRow} />}

      {/* Travel details (UX_REDESIGN Part 2 "People additions"): self-service
          arrival/departure — the events land on the Plan board automatically. */}
      {myParticipant && (
        <Card>
          <Card.Content className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 break-words">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Your travel</h3>
                {hasAnyTravel ? (
                  <div className="text-sm text-[var(--text-secondary)] mt-1 space-y-0.5">
                    {myTravel.arrival && (
                      <p>
                        ✈️ Arrive {formatDateShort(myTravel.arrival.event_date)}
                        {myTravel.arrival.start_time ? ` · ${formatTime(myTravel.arrival.start_time)} local` : ''}
                        {travelEventFlightRef(myTravel.arrival) ? ` · ${travelEventFlightRef(myTravel.arrival)}` : ''}
                        {travelEventAirportCode(myTravel.arrival) ? ` · ${travelEventAirportCode(myTravel.arrival)}` : ''}
                        {travelLegSummary(myTravel.arrival) && (
                          <span className="block text-xs text-[var(--text-muted)]">{travelLegSummary(myTravel.arrival)}</span>
                        )}
                      </p>
                    )}
                    {myTravel.departure && (
                      <p>
                        🧳 Depart {formatDateShort(myTravel.departure.event_date)}
                        {myTravel.departure.start_time ? ` · ${formatTime(myTravel.departure.start_time)} local` : ''}
                        {travelEventFlightRef(myTravel.departure) ? ` · ${travelEventFlightRef(myTravel.departure)}` : ''}
                        {travelEventAirportCode(myTravel.departure) ? ` · ${travelEventAirportCode(myTravel.departure)}` : ''}
                        {travelLegSummary(myTravel.departure) && (
                          <span className="block text-xs text-[var(--text-muted)]">{travelLegSummary(myTravel.departure)}</span>
                        )}
                      </p>
                    )}
                    {sharedTravel && (
                      <p className="text-xs text-[var(--text-muted)]">Added by an organiser for more than one person.</p>
                    )}
                    {myExtraCount > 0 && (
                      <p className="text-xs text-[var(--text-muted)]">
                        +{myExtraCount} more {myExtraCount === 1 ? 'journey' : 'journeys'}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--text-muted)] mt-1">
                    {readOnly ? 'No travel was added.' : 'When do you arrive and leave? It helps with pickups and fair cost splits.'}
                  </p>
                )}
              </div>
              {!readOnly && (
                <Button variant="outline" size="sm" onClick={onOpenTravel}>
                  {hasAnyTravel ? 'Edit' : 'Add'}
                </Button>
              )}
            </div>
          </Card.Content>
        </Card>
      )}

      {confirmationEnabled ? (
        <Tabs value={view} onChange={(v) => setView(v as typeof view)}>
          <Tabs.List>
            <Tabs.Tab value="list">List</Tabs.Tab>
            {showGraphTab && <Tabs.Tab value="graph">Dependencies</Tabs.Tab>}
            {showWaitlistTab && <Tabs.Tab value="waitlist">Waitlist{counts.waitlist > 0 ? ` (${counts.waitlist})` : ''}</Tabs.Tab>}
          </Tabs.List>

          <div className="mt-4">
            <Tabs.Panel value="list">
              <ParticipantList
                participants={participants || []}
                currentUserId={user?.id}
                standings={isOrganizer ? standings : undefined}
                groupByStatus
                onSelect={readOnly ? undefined : (p) => {
                  // Only the current user can edit their own status --
                  // ParticipantList only renders a self row as a tappable
                  // button (grouped view) or nothing at all (flat view when
                  // confirmation tracking is off), so onSelect is only ever
                  // invoked for `user`'s own row.
                  openStatus(p)
                }}
                canManage={isOrganizer}
                onManage={(p) => setManageParticipant(p)}
              />
            </Tabs.Panel>
            {showGraphTab && (
              <Tabs.Panel value="graph">
                <DependencyGraph participants={participants || []} />
              </Tabs.Panel>
            )}
            {showWaitlistTab && (
              <Tabs.Panel value="waitlist">
                <WaitlistPanel tripId={tripId} participants={participants || []} isOrganizer={isOrganizer} capacityLimit={trip.capacity_limit} trackingOn={confirmationEnabled} />
              </Tabs.Panel>
            )}
          </div>
        </Tabs>
      ) : (
        // Confirmation tracking off → only the roster view exists, so a
        // one-tab "List" strip is pure chrome; render the list directly.
        <ParticipantList
          participants={participants || []}
          currentUserId={user?.id}
          groupByStatus={false}
          onSelect={readOnly ? undefined : (p) => openStatus(p)}
          canManage={isOrganizer}
          onManage={(p) => setManageParticipant(p)}
        />
      )}

      {confirmationEnabled && (
        <StatusModal
          isOpen={!!statusModalParticipant}
          onClose={() => setStatusModalParticipant(null)}
          tripId={tripId}
          participant={statusModalParticipant}
          participants={participants || []}
          capacityLimit={trip.capacity_limit}
          confirmedCount={counts.confirmed}
          initialAnswer={statusPreset}
        />
      )}

      <ConfirmationSettingsSheet
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        tripId={tripId}
        isOrganizer={isOrganizer}
      />


      {isOrganizer && (
        <AddParticipantModal
          isOpen={addParticipantOpen}
          onClose={() => setAddParticipantOpen(false)}
          tripId={tripId}
          existingParticipantIds={(participants || []).map((p) => p.user_id)}
          onSuccess={() => {}}
        />
      )}

      {/* Conditionally mounted (rather than always-mounted + isOpen) so the
          balance lookup inside only fires while an organizer/admin actually
          has it open. */}
      {manageParticipant && (
        <ManageParticipantSheet
          tripId={tripId}
          participant={manageParticipant}
          onClose={() => setManageParticipant(null)}
          participants={participants || []}
          baseCurrency={trip.base_currency}
          frozen={trip.settlement_snapshot != null}
          confirmationEnabled={confirmationEnabled}
          currentUserId={user?.id}
        />
      )}
    </div>
  )
}
