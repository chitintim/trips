// one-primary: the caller says whether "Send the trip link" is the filled button; the sheets it opens have their own
import { useState } from 'react'
import { Button, Modal, SheetDone } from '../../../components/ui'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useAuth } from '../../../hooks/useAuth'
import { useCurrentUserRow, useTrip } from '../../../lib/queries/useTrip'
import { inviteShareText, inviteUrl } from '../lib/inviteLink'
import { firstNameOf } from '../lib/personName'
import { useTripInvitations } from '../lib/useTripInvitations'
import { InviteLinkPanel } from './InviteLinkPanel'

interface SendTripLinkProps {
  tripId: string
  /** Who it is for, by first name. */
  name: string
  variant?: 'primary' | 'secondary'
  size?: 'sm'
  fullWidth?: boolean
}

/**
 * "Send the trip link": the message with the live invite link, for the organiser to send themselves. With no live link it opens the invite panel,
 * where one is made. The app sends nothing. Draw it only for organisers.
 */
export function SendTripLink({ tripId, name, variant = 'secondary', size, fullWidth = true }: SendTripLinkProps) {
  const { user } = useAuth()
  const { data: trip } = useTrip(tripId)
  const { data: me } = useCurrentUserRow(user?.id)
  const links = useTripInvitations(tripId, true)
  const live = links.data?.find((l) => l.state === 'live')
  const [open, setOpen] = useState<'message' | 'panel' | null>(null)
  const inviterName = firstNameOf(me) || null
  const asking = !trip || trip.confirmation_enabled === true

  const start = async () => {
    // Another organiser may have switched the link off since this was read: read again, so a dead link is not sent.
    const fresh = await links.refetch()
    setOpen(fresh.data?.some((l) => l.state === 'live') ? 'message' : 'panel')
  }

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} onClick={() => void start()} isLoading={links.isFetching && !open}>
        Send the trip link
      </Button>
      {open === 'message' && live && (
        <ShareMessageSheet
          title={`Send ${name} the trip link`}
          message={inviteShareText({ tripName: trip?.name ?? 'the trip', inviterName, url: inviteUrl(live.code), asking })}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'panel' && (
        <Modal isOpen onClose={() => setOpen(null)} title="Share an invite link" size="md">
          <InviteLinkPanel tripId={tripId} tripName={trip?.name ?? 'the trip'} inviterName={inviterName} asking={asking} />
          <SheetDone onDone={() => setOpen(null)} />
        </Modal>
      )}
    </>
  )
}
