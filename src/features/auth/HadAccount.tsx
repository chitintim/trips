/**
 * The two ends of signing up from a trip link that are not the welcome screen: an address that already had an account (review 143 item 17:
 * signed in, on the trip, nothing typed saved over what they had), and a link that was refused for good once the account was in hand (159 S2).
 */
import { useId } from 'react'
import { Button, Card } from '../../components/ui'
import { AuthLayout } from './AuthLayout'

function SignedInEnd({ title, sentence, action, onAction }: { title: string; sentence: string; action: string; onAction: () => void }) {
  const id = useId()
  return (
    <AuthLayout title={title} step={title} describedBy={id}>
      <Card>
        <Card.Content className="space-y-4">
          <p id={id} className="break-words text-body text-[var(--text-primary)]">
            {sentence}
          </p>
          <Button fullWidth onClick={onAction}>
            {action}
          </Button>
        </Card.Content>
      </Card>
    </AuthLayout>
  )
}

export function HadAccount({ tripId, onOpen }: { tripId: string | null | undefined; onOpen: () => void }) {
  return (
    <SignedInEnd
      title="You’re signed in"
      sentence="You already had an account, so you're signed in to it. Your password and name haven't changed."
      action={tripId ? 'Open the trip' : 'Go to my trips'}
      onAction={onOpen}
    />
  )
}

/** The invitation cannot be used, so nothing to try again: say why (the server's words say who to ask) and what did happen. */
export function InviteRefused({ existing, reason, onOpen }: { existing: boolean; reason: string; onOpen: () => void }) {
  return (
    <SignedInEnd
      title={existing ? 'You’re signed in' : 'Your account is ready'}
      sentence={`${reason} ${existing ? 'Your account hasn’t changed.' : 'Your account was created and you’re signed in.'}`}
      action="Go to my trips"
      onAction={onOpen}
    />
  )
}
