import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Input, Modal, SheetForm } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { blockerText, CONFIRM_PHRASE, requestDeletion, type Blocker } from '../../account/lib/accountApi'
import { UnfinishedDeletions } from './UnfinishedDeletions'

/* users.is_test / deleted_at are not in the generated types yet. */
/* eslint-disable @typescript-eslint/no-explicit-any */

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

  const accounts = useQuery({
    queryKey: ['test-accounts'],
    retry: false,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from('users').select('id, full_name, email').eq('is_test', true).is('deleted_at', null).order('email')
      if (error) throw error
      return (data ?? []) as TestAccount[]
    },
  })

  const open = (account: TestAccount | null) => {
    setTarget(account)
    setTyped('')
    setFailure(null)
  }

  const remove = async () => {
    if (!target) return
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
      <Card className="mt-6 space-y-3 p-4">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Test accounts</h2>
        <ul className="space-y-2">
          {accounts.data?.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 text-sm text-[var(--text-primary)]">
              <span className="min-w-0 truncate">
                {a.full_name || a.email} <span className="text-[var(--text-muted)]">{a.email}</span>
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => open(a)} aria-label={`Remove the test account ${a.email}`}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        {target && (
          <Modal isOpen onClose={busy ? () => {} : () => open(null)} size="sm" title="Remove a test account">
            <SheetForm onSubmit={remove} submitLabel="Remove account" submitVariant="danger" submitDisabled={typed.trim().toLowerCase() !== CONFIRM_PHRASE} pending={busy} onCancel={() => open(null)} autoFocusSingleField={false}>
              <p className="text-sm text-[var(--text-secondary)]">
                {target.email} will not be able to sign in again, and its name becomes “Deleted member”. This cannot be undone. Money records stay. If it is on a trip with real people, the usual rules apply (nothing owed, not the only organiser).
              </p>
              {failure && (
                <div role="alert" className="text-sm text-[var(--text-danger-on-soft)]">
                  <p>{failure.message}</p>
                  <ul className="list-disc pl-5">
                    {failure.blockers.map((b, i) => (
                      <li key={i}>{blockerText(b, 'they')}</li>
                    ))}
                  </ul>
                </div>
              )}
              <Input label={`Type “${CONFIRM_PHRASE}” to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </SheetForm>
          </Modal>
        )}
      </Card>
    </>
  )
}
