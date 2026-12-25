import { useState, useRef } from 'react'
import { keepFocus, rememberFocus } from '../lib/keepFocus'
import { Button, Disclosure, Skeleton, useToast } from '../../../components/ui'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { describeInviteLink, inviteShareText, inviteUrl } from '../lib/inviteLink'
import { loadView } from '../../../lib/queries/loadView'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { tripPlaces } from '../lib/rsvpStanding'
import { useCreateTripInvitation, useRevokeInvitation, useTripInvitations, type TripInvitation } from '../lib/useTripInvitations'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

interface InviteLinkPanelProps {
  tripId: string
  tripName: string
  /** The trip asks "Are you coming?". Off, the words say so and offer to switch it on. */
  asking?: boolean
  onAskThem?: () => void
}

const FULL_WORDS = 'The trip is full, so new people go on the waitlist.'

/**
 * "Share an invite link": the organiser's way to bring in a friend who has no account yet (PROD-01).
 * One live link is shown big, with the phone's own share sheet (it carries WhatsApp, Messages, email) and a copy button.
 * Older links are listed underneath with a switch-off button; the site admin sees every link in the admin list as well.
 */
// one-primary: "Make an invite link" shows only when there is no link; Share or Copy only when there is one.
export function InviteLinkPanel({ tripId, tripName, asking = true, onAskThem }: InviteLinkPanelProps) {
  const { showToast } = useToast()
  const linksQuery = useTripInvitations(tripId, true)
  const { data: links, refetch } = linksQuery
  const view = loadView(linksQuery)
  const { data: trip } = useTrip(tripId)
  const { data: participants } = useParticipants(tripId)
  // Said beside the link: whoever uses it waits for a place.
  const free = !!trip && !!participants && trip.confirmation_enabled === true ? tripPlaces(trip, participants).free : null
  const full = free !== null && free <= 0
  const create = useCreateTripInvitation(tripId)
  const revoke = useRevokeInvitation(tripId)
  const [shownUrl, setShownUrl] = useState<string | null>(null)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const live = (links ?? []).filter((l) => l.state === 'live')
  const main = live[0]
  const others = (links ?? []).filter((l) => l.id !== main?.id)

  const urlFor = (l: TripInvitation) => inviteUrl(l.code)

  const copy = async (l: TripInvitation) => {
    const url = urlFor(l)
    try {
      await navigator.clipboard.writeText(url)
      showToast({ type: 'success', message: 'Link copied' })
    } catch {
      setShownUrl(url)
      showToast({ type: 'info', message: 'Press and hold the link to copy it' })
    }
  }

  const share = async (l: TripInvitation) => {
    const url = urlFor(l)
    try {
      // The link is in the words: with a `url` as well some apps print it twice.
      await navigator.share({ title: tripName, text: inviteShareText({ tripName, url, asking }) })
    } catch (err) {
      // Closing the share sheet is not an error.
      if (err instanceof DOMException && err.name === 'AbortError') return
      setShownUrl(url)
    }
  }

  // Making or switching off a link replaces the button that was used: focus goes to the panel's first button.
  const panel = useRef<HTMLDivElement>(null)
  const first = () => panel.current?.querySelector<HTMLButtonElement>('button')

  const make = () => {
    rememberFocus()
    create.mutate(
      {},
      {
        onSuccess: () => {
          keepFocus(first)
          showToast({ type: 'success', message: 'Invite link made' })
        },
        onError: (err) => {
          keepFocus(first)
          showToast({ type: 'error', message: "Couldn't make the link", description: friendlyMessage(err) })
        },
      }
    )
  }

  const switchOff = (l: TripInvitation) => {
    rememberFocus()
    revoke.mutate(l.id, {
      onSuccess: () => {
        keepFocus(first)
        showToast({ type: 'success', message: 'Link switched off', description: 'It no longer lets anyone in.' })
      },
      onError: (err) => {
        keepFocus(first)
        showToast({ type: 'error', message: "Couldn't switch it off", description: friendlyMessage(err) })
      },
    })
  }

  const expires = (l: TripInvitation) => formatInstantDay(l.expires_at, deviceZone())

  if (view === 'loading') return <Skeleton variant="list" lines={2} />

  if (view === 'failed') {
    return (
      <div className="space-y-2">
        <p className="text-body text-[var(--text-secondary)]">We couldn&apos;t load the invite links.</p>
        <Button variant="secondary" size="sm" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <div ref={panel} className="space-y-3">
      {!asking && (
        <div className="space-y-2">
          <p className="text-body text-[var(--text-secondary)]">Anyone with this link can join the trip. You aren&apos;t asking if people are coming.</p>
          {onAskThem && (
            <Button variant="secondary" size="sm" onClick={onAskThem}>
              Ask if they're coming
            </Button>
          )}
        </div>
      )}
      {main ? (
        <div className="space-y-3 rounded-card bg-[var(--surface-sunken)] p-4">
          <p className="select-all break-all text-body text-[var(--text-primary)]" data-testid="invite-link-url">
            {urlFor(main)}
          </p>
          <div className="flex flex-wrap gap-2">
            {canShare && (
              <Button size="sm" onClick={() => share(main)}>
                Share link
              </Button>
            )}
            <Button size="sm" variant={canShare ? 'secondary' : 'primary'} onClick={() => copy(main)}>
              Copy link
            </Button>
          </div>
          <p className="text-meta text-[var(--text-muted)]">{describeInviteLink(main, expires(main))}</p>
          {full && <p className="text-meta text-[var(--text-secondary)]">{FULL_WORDS}</p>}
          {shownUrl && <p className="select-all break-all text-meta text-[var(--text-secondary)]">{shownUrl}</p>}
        </div>
      ) : (
        <div className="space-y-3">
          {asking && <p className="text-body text-[var(--text-secondary)]">Make a link and send it to your friends. Anyone with the link can join this trip and say if they&apos;re coming.</p>}
          {full && <p className="text-body text-[var(--text-secondary)]">{FULL_WORDS}</p>}
          <Button fullWidth onClick={make} isLoading={create.isPending}>
            Make an invite link
          </Button>
        </div>
      )}

      {main && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="danger-quiet" onClick={() => switchOff(main)} isLoading={revoke.isPending && revoke.variables === main.id}>
            Switch this link off
          </Button>
          <Button size="sm" variant="quiet" onClick={make} isLoading={create.isPending}>
            Make another link
          </Button>
        </div>
      )}

      {others.length > 0 && (
        <div className="-mx-[16px]">
          <Disclosure title={`Other links (${others.length})`}>
            <ul className="space-y-2 px-4">
              {others.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-words text-meta text-[var(--text-muted)]">
                    Made by {l.created_by_name}. {describeInviteLink(l, expires(l))}
                  </span>
                  {l.state === 'live' && (
                    <Button size="sm" variant="danger-quiet" onClick={() => switchOff(l)}>
                      Switch off
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      )}
    </div>
  )
}
