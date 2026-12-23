import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Card, Input, Modal, Row, Section, SheetForm } from '../../../components/ui'
import { blockerText, requestDeletion, type Blocker } from '../../account/lib/accountApi'
import { UnfinishedDeletions } from './UnfinishedDeletions'
import { ADMIN_USERS_KEY, listUsersForAdmin } from '../lib/listUsers'

interface TestAccount {
  id: string
  full_name: string | null
  email: string
}

/** Site admin: remove accounts marked as test accounts. Shows nothing when none are marked. */
export function RemoveTestAccounts() {
  const queryClient = useQueryClient()
  const [target, setTarget] = useState<TestAccount | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ message: string; blockers: Blocker[] } | null>(null)

  // The same list the Users tab reads, filtered here: `is_test` is not a column anybody may filter on.
  const accounts = useQuery({
    queryKey: ADMIN_USERS_KEY,
    retry: false,
    queryFn: listUsersForAdmin,
    select: (people): TestAccount[] => (people ?? []).filter((p) => p.is_test && !p.deleted_at).sort((a, b) => a.email.localeCompare(b.email)),
  })

  const open = (account: TestAccount | null) => {
    setTarget(account)
    setTyped('')
    setFailure(null)
  }

  const confirmed = !!target && typed.trim().toLowerCase() === target.email.toLowerCase()

  const remove = async () => {
    if (!target || !confirmed) return
    setBusy(true)
    setFailure(null)
    const result = await requestDeletion({ action: 'remove_test_account', userId: target.id })
    setBusy(false)
    if (result.ok) open(null)
    else setFailure(result)
    await queryClient.invalidateQueries()
  }

  if (!accounts.data?.length && !target) return <UnfinishedDeletions />

  return (
    <>
      <UnfinishedDeletions />
      <Section title="Test accounts" className="mt-6">
        {!!accounts.data?.length && (
          <Card noPadding>
            {accounts.data.map((a) => (
              <Row
                key={a.id}
                title={a.full_name || a.email}
                meta={a.full_name ? a.email : undefined}
                action={
                  <Button type="button" variant="danger-quiet" size="sm" onClick={() => open(a)} aria-label={`Remove the test account ${a.email}`}>
                    Remove
                  </Button>
                }
              />
            ))}
          </Card>
        )}
        {target && (
          <Modal isOpen onClose={busy ? () => {} : () => open(null)} size="sm" title="Remove a test account">
            <SheetForm onSubmit={remove} submitLabel="Remove account" submitVariant="danger" missing={confirmed ? null : { text: 'Type the email address to confirm.', field: 'remove-test-email' }} pending={busy} autoFocusSingleField={false}>
              <p className="break-words text-body text-[var(--text-secondary)]">
                {target.email} will not be able to sign in again, and its name becomes “Deleted member”. This cannot be undone. Money records stay. If it is on a trip with real people, the usual rules apply (nothing owed, not the only organiser).
              </p>
              {failure && (
                <Banner tone="danger" role="alert">
                  <p>{failure.message}</p>
                  <ul className="list-disc pl-6">
                    {failure.blockers.map((b, i) => (
                      <li key={i}>{blockerText(b, 'they')}</li>
                    ))}
                  </ul>
                </Banner>
              )}
              <Input id="remove-test-email" label={`Type ${target.email} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </SheetForm>
          </Modal>
        )}
      </Section>
    </>
  )
}
