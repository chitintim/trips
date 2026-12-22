// one-primary: the filled buttons belong to different steps of the page
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Banner, Button, Card, DateTile, EmptyState, Icon, Row, Skeleton, useToast } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { supabase } from '../lib/supabase'
import { useTrips } from '../lib/queries/useTrip'
import { parseAiAutonomy } from '../features/organizer/lib/aiAutonomy'
import { isEligibleForAutoApply } from '../features/chat/lib/autoApply'
import { applyAction, describeAction, parseProposalActions, saveAppliedKey, undoCreatedEntity } from '../features/chat/lib/applyProposal'
import type { ToastOptions } from '../components/ui'
import type { Json } from '../types/database.types'
import type { IngestResult } from '../shared/contracts'
import type { Trip } from '../types'
import {
  buildIngestBody,
  eligibleShareTrips,
  readSharedPayload,
  shareOutcomeCopy,
  sharedLink,
  startingStage,
  type ShareOutcome,
  type SharePayload,
  type ShareStage,
} from './shareFlow'
import { readyShareImage } from './shareImage'
import { ReceiptUploadError } from '../lib/receiptUpload'
import { ingestFailureReason } from '../features/decisions/lib/ingestError'
import { OfflineBanner } from '../components/layout/OfflineBanner'
import { linkName } from '../lib/readableTitle'

/**
 * /share route (UX_REDESIGN.md Part 3 "Ambient AI" #1, "Share target"):
 * lands here after the OS share sheet (Android: share directly from
 * Gmail/Booking/Airbnb/Photos into the installed PWA) hands off through
 * the service worker, or via the GET fallback / this page linked directly.
 * Shows what was shared and the trips the person is on, and ONLY when they
 * tap a trip calls the existing `ingest` edge function (it never runs by
 * itself, whatever the address or the share sheet carried, so a hostile link
 * cannot make the app read or fetch anything on its own). That lets the
 * resulting ai_proposals row surface as review cards on that trip's chat
 * (ChatSheet already renders any pending proposal for the trip as an
 * "orphan proposal" — see ChatSheet.tsx — so this page doesn't need its
 * own review-card UI, just a confirmation + a link into the trip).
 *
 * Platform reality, stated plainly (workstream judgment call, reported per
 * the brief): GitHub Pages is 100% static, so a POST share_target (the
 * only method that can carry shared files) needs SOMETHING running
 * client-side to receive the request — there is no server. This ships a
 * minimal, hand-rolled service worker (public/sw.js, ~90 lines, no
 * workbox) whose only job is catching that one POST and stashing the
 * payload in Cache Storage before redirecting here. Android/Chrome:
 * installed PWA gets a real "Share to Trips" target with title/text/url
 * AND images. iOS Safari: Apple has never implemented share_target at
 * all (any method) — there is no way to appear in iOS's native share
 * sheet from a web app, service worker or not. iOS users keep using the
 * existing paste/photo entry points (PasteALinkSheet, quick-capture)
 * instead; this page still works for them if reached directly (e.g. a
 * bookmark), it just never appears as an OS share target.
 */
export function SharePage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: trips, isLoading: tripsLoading } = useTrips()

  const [payload, setPayload] = useState<SharePayload | null>(null)
  const [stage, setStage] = useState<ShareStage>('loading')
  const [error, setError] = useState<string | null>(null)
  const [resultTripId, setResultTripId] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<ShareOutcome>('staged_organiser')

  useEffect(() => {
    let cancelled = false
    readSharedPayload().then((read) => {
      if (cancelled) return
      setPayload(read?.payload ?? null)
      // Whatever was shared, nothing is sent until the person taps a trip (or "Use this" for a link).
      setStage(startingStage(read))
    })
    return () => {
      cancelled = true
    }
  }, [])

  const eligibleTrips = useMemo(() => eligibleShareTrips(trips), [trips])

  // Only ever called from a tap.
  const runIngest = async (tripId: string) => {
    if (!payload || !user) return
    setStage('ingesting')
    setError(null)
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('ingest', { body: buildIngestBody(await readyShareImage(payload), tripId) })
      if (invokeError) throw invokeError
      if (!data?.success) throw new Error(data?.error || "Couldn't process what you shared")

      const result = data.result as IngestResult
      if (result.classification === 'option') {
        // An option needs a section the ingest call can't choose, so it is not staged: the person adds it from
        // the trip's Plan with "Paste a link" (the link is shown below to copy).
        setOutcome('option')
        setResultTripId(tripId)
        setStage('done')
        return
      }

      // AI autonomy dial (UX_REDESIGN.md Part 3 "Ambient AI" #2): this share IS the current user's own upload by
      // construction (they just tapped it), so if the trip has opted into auto_own_uploads and the parse is
      // clean/high-confidence, apply immediately instead of waiting on the chat's review card.
      const trip = (trips ?? []).find((t) => t.id === tripId)
      const aiAutonomy = trip ? parseAiAutonomy(trip.chase_settings) : 'suggest'
      const proposalId: string | null = data.proposal_id ?? null
      const rawActions = data.proposal?.actions ?? null

      const eligible =
        proposalId &&
        rawActions &&
        isEligibleForAutoApply(
          {
            aiAutonomy,
            isOwnUpload: true,
            classification: result.classification,
            reconciliation: data.reconciliation ?? null,
          },
          rawActions
        )

      if (eligible && trip) {
        await autoApplyProposal(proposalId, rawActions, trip, user.id, showToast)
        setOutcome('auto_applied')
      } else {
        setOutcome(trip?.my_role === 'organizer' ? 'staged_organiser' : 'staged_participant')
      }

      setResultTripId(tripId)
      setStage('done')
    } catch (err) {
      console.error('[share] ingest failed', err)
      // A photo that could not be prepared, or the function's own reason (too large, today's limit), in their words.
      const reason = err instanceof ReceiptUploadError ? err.message : await ingestFailureReason(err)
      setError(reason ?? "We couldn't read what you shared. Check your connection and try again.")
      setStage('error')
    }
  }

  if (!user) {
    // ProtectedRoute normally handles this, but a share-sheet cold-start
    // can land here before auth resolves — a short skeleton is better than
    // a flash of nothing.
    return (
      <div className="mx-auto max-w-md p-4">
        <Skeleton variant="list" lines={3} />
      </div>
    )
  }

  const link = payload ? sharedLink(payload) : null

  return (
    <div className="min-h-screen bg-[var(--surface-page)]">
      <div className="mx-auto max-w-md space-y-4 p-4">
        {/* Reading a shared booking can take a minute: say "Still trying" here too (this page is outside AppShell). */}
        <OfflineBanner />
        <h1 className="text-title text-[var(--text-primary)]">Add to a trip</h1>

        {(stage === 'loading' || (tripsLoading && stage !== 'empty')) && (
          <Card>
            <Skeleton variant="list" lines={3} />
          </Card>
        )}

        {stage === 'empty' && (
          <EmptyState
            icon={<Icon name="share" />}
            title="Nothing was shared"
            description="Share a link, photo, or text into Trips from another app, or use Paste a link or Add expense inside a trip instead."
            action={
              <Button variant="secondary" onClick={() => navigate('/')}>
                Back to your trips
              </Button>
            }
          />
        )}

        {stage === 'confirm_link' && payload && (
          <Card>
            <Card.Content className="space-y-3">
              <SharePreview payload={payload} />
              <p className="text-body text-[var(--text-secondary)]">
                This came from a link you opened, not from your phone's share menu. Only use it if you trust where the link came from.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setStage('pick_trip')}>Use this</Button>
                <Button variant="secondary" onClick={() => navigate('/')}>
                  Not now
                </Button>
              </div>
            </Card.Content>
          </Card>
        )}

        {stage === 'pick_trip' && payload && !tripsLoading && (
          <>
            <Card>
              <SharePreview payload={payload} />
              <p className="mt-3 text-body text-[var(--text-secondary)]">
                {eligibleTrips.length === 0 ? "You aren't on any current trips to add this to." : 'Which trip is this for? Nothing is sent until you tap one.'}
              </p>
            </Card>
            {eligibleTrips.length > 0 && (
              <Card noPadding>
                {eligibleTrips.map((trip) => (
                  <Row key={trip.id} leading={<DateTile seed={trip.id} date={trip.start_date} />} title={trip.name} meta={trip.location} onClick={() => runIngest(trip.id)} />
                ))}
              </Card>
            )}
          </>
        )}

        {stage === 'ingesting' && (
          <Card>
            <Card.Content>
              <Skeleton variant="list" lines={3} />
              <p role="status" className="mt-3 text-body text-[var(--text-muted)]">
                Reading what you shared…
              </p>
            </Card.Content>
          </Card>
        )}

        {stage === 'done' && resultTripId && (
          <Card>
            <Card.Content className="space-y-3 text-center">
              <Icon name={shareOutcomeCopy(outcome).icon} className="mx-auto text-[var(--text-muted)]" />
              <p className="text-body text-[var(--text-secondary)]">{shareOutcomeCopy(outcome).text}</p>
              {outcome === 'option' && link && <p className="break-all text-meta text-[var(--text-secondary)]">{linkName(link)}</p>}
              <div className="flex flex-wrap justify-center gap-2">
                {outcome === 'option' && link && typeof navigator !== 'undefined' && navigator.clipboard && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(link).then(() => showToast({ type: 'success', message: 'Link copied' }))
                    }}
                  >
                    Copy the link
                  </Button>
                )}
                <Button onClick={() => navigate(`/${resultTripId}`)}>Open the trip</Button>
              </div>
            </Card.Content>
          </Card>
        )}

        {stage === 'error' && (
          <Banner
            tone="danger"
            role="alert"
            action={
              <div className="flex flex-wrap gap-2">
                {payload && <Button onClick={() => setStage('pick_trip')}>Try again</Button>}
                <Button variant="secondary" onClick={() => navigate('/')}>
                  Back to your trips
                </Button>
              </div>
            }
          >
            {error}
          </Banner>
        )}
      </div>
    </div>
  )
}

/**
 * Applies the single action of a fresh, auto-apply-eligible proposal
 * immediately under the current user's JWT (same `applyAction` code path
 * manual review uses — see applyProposal.ts), marks the proposal
 * 'approved' + activity-logged as "(auto-applied)", and shows a toast with
 * an inline Undo (deletes exactly the row that was just created). Deletes/
 * updates are never reachable here — isEligibleForAutoApply already
 * excludes them structurally.
 */
async function autoApplyProposal(
  proposalId: string,
  rawActions: Json,
  trip: Trip,
  userId: string,
  showToast: (options: ToastOptions) => void
): Promise<void> {
  const entries = parseProposalActions(rawActions)
  const entry = entries[0]
  if (!entry?.action) return

  const createdRef = await applyAction(entry.action, { tripId: trip.id, userId, baseCurrency: trip.base_currency || 'GBP' })
  saveAppliedKey(proposalId, entry.key)

  await supabase.from('ai_proposals').update({ status: 'approved', reviewed_by: userId, applied_at: new Date().toISOString() }).eq('id', proposalId)

  await supabase.from('activity_feed').insert({
    trip_id: trip.id,
    actor: userId,
    verb: 'proposal_auto_applied',
    entity: { type: 'ai_proposal', id: proposalId, label: describeAction(entry.action).summary } as unknown as Json,
    metadata: { auto_applied: true } as unknown as Json,
  })

  const desc = describeAction(entry.action)
  showToast({
    type: 'success',
    message: `${desc.title} — added to plan (auto)`,
    description: desc.summary,
    duration: 10000,
    action: createdRef
      ? {
          label: 'Undo',
          onClick: () => {
            void undoCreatedEntity(createdRef)
            showToast({ type: 'info', message: 'Undone', description: `"${desc.summary}" was removed.` })
          },
        }
      : undefined,
  })
}

function SharePreview({ payload }: { payload: SharePayload }) {
  return (
    <div className="space-y-1 rounded-control bg-[var(--surface-sunken)] p-3">
      <p className="text-meta font-semibold text-[var(--text-muted)]">Shared with you</p>
      {payload.title && <p className="break-words text-body font-medium text-[var(--text-primary)]">{payload.title}</p>}
      {payload.text && <p className="break-words text-body text-[var(--text-secondary)]">{payload.text}</p>}
      {payload.url && <p className="break-all text-body text-[var(--text-secondary)]">{linkName(payload.url)}</p>}
      {payload.images.length > 0 && (
        <p className="flex items-center gap-2 text-meta text-[var(--text-muted)]">
          <Icon name="image" size={20} />
          {payload.images.length} image{payload.images.length === 1 ? '' : 's'} shared
        </p>
      )}
    </div>
  )
}
