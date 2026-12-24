/**
 * Shown after signing up from a trip link with an address that already had an account (review 143 item 17): they are signed in and on the
 * trip, and nothing typed on the sign-up form was saved over what they had.
 */
import { Button, Card } from '../../components/ui'
import { AuthLayout } from './AuthLayout'

export function HadAccount({ tripId, onOpen }: { tripId: string | null | undefined; onOpen: () => void }) {
  return (
    <AuthLayout title="You’re signed in">
      <Card>
        <Card.Content className="space-y-4">
          <p role="status" className="text-body text-[var(--text-primary)]">
            You already had an account, so you're signed in to it. Your password and name haven't changed.
          </p>
          <Button fullWidth onClick={onOpen}>
            {tripId ? 'Open the trip' : 'Go to my trips'}
          </Button>
        </Card.Content>
      </Card>
    </AuthLayout>
  )
}
