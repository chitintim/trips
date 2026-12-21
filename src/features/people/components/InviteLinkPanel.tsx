import { useState } from 'react'
import { Button, Skeleton, useToast } from '../../../components/ui'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { describeInviteLink, inviteShareText, inviteUrl } from '../lib/inviteLink'
import { useCreateTripInvitation, useRevokeInvitation, useTripInvitations, type TripInvitation } from '../lib/useTripInvitations'

interface InviteLinkPanelProps {
  tripId: string
  tripName: string
  /** First name of the signed-in organiser, for the message that goes with the link. */
  inviterName?: string | null
}

/**
 * "Share an invite link": the organiser's way to bring in a friend who has no account yet (PROD-01).
 * One live link is shown big, with the phone's own share sheet (it carries WhatsApp, Messages, email) and a copy button.
 * Older links are listed underneath with a switch-off button; the site admin sees every link in the admin list as well.
 */
export function InviteLinkPanel({ tripId, tripName, inviterName }: InviteLinkPanelProps) {
  const { showToast } = useToast()
  const { data: links, isLoading, isError, refetch } = useTripInvitations(tripId, true)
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
      await navigator.share({ title: tripName, text: inviteShareText({ tripName, inviterName, url }), url })
    } catch (err) {
      // Closing the share sheet is not an error.
      if (err instanceof DOMException && err.name === 'AbortError') return
      setShownUrl(url)
    }
  }

  const make = () =>
    create.mutate(
      {},
      {
        onSuccess: () => showToast({ type: 'success', message: 'Invite link made' }),
        onError: (err) => showToast({ type: 'error', message: "Couldn't make the link", description: err instanceof Error ? err.message : undefined }),
      }
    )

  const switchOff = (l: TripInvitation) =>
    revoke.mutate(l.id, {
      onSuccess: () => showToast({ type: 'success', message: 'Link switched off', description: 'It no longer lets anyone in.' }),
      onError: (err) => showToast({ type: 'error', message: "Couldn't switch it off", description: err instanceof Error ? err.message : undefined }),
    })

  const expires = (l: TripInvitation) => formatInstantDay(l.expires_at, deviceZone())

  if (isLoading) return <Skeleton variant="card" height={96} />

  if (isError) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-[var(--text-secondary)]">We couldn&apos;t load the invite links.</p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {main ? (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-sunken)] p-3 space-y-3">
          <p className="text-sm break-all select-all text-[var(--text-primary)]" data-testid="invite-link-url">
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
          <p className="text-xs text-[var(--text-muted)]">{describeInviteLink(main, expires(main))}</p>
          {shownUrl && <p className="text-xs break-all select-all text-[var(--text-secondary)]">{shownUrl}</p>}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-[var(--text-secondary)]">Make a link and send it to your friends. Anyone with the link can join this trip and say if they&apos;re coming.</p>
          <Button onClick={make} isLoading={create.isPending}>
            Make an invite link
          </Button>
        </div>
      )}

      {main && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => switchOff(main)} isLoading={revoke.isPending && revoke.variables === main.id}>
            Switch this link off
          </Button>
          <Button size="sm" variant="ghost" onClick={make} isLoading={create.isPending}>
            Make another link
          </Button>
        </div>
      )}

      {others.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-[var(--text-secondary)]">Other links ({others.length})</summary>
          <ul className="mt-2 space-y-2">
            {others.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-2">
                <span className="text-xs text-[var(--text-muted)] min-w-0">
                  Made by {l.created_by_name}. {describeInviteLink(l, expires(l))}
                </span>
                {l.state === 'live' && (
                  <Button size="sm" variant="ghost" onClick={() => switchOff(l)}>
                    Switch off
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
