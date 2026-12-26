import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banner, Button, Icon, Input, Modal, Row, SheetForm, Skeleton } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { loadView } from '../../../lib/queries/loadView'
import { blockerText, checkAccountDeletion, CONFIRM_PHRASE, requestDeletion, type MyBlocker } from '../lib/accountApi'
import { leaveAfterDeletion } from '../lib/leaveAfterDeletion'

export function DeleteAccountSheet({ onClose, onDeleted = leaveAfterDeletion }: { onClose: () => void; onDeleted?: () => Promise<void> }) {
  const check = useQuery({ queryKey: ['account-deletion-check'], queryFn: checkAccountDeletion, staleTime: 0, gcTime: 0, retry: false })
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ message: string; blockers: MyBlocker[] } | null>(null)

  const blockers = failure?.blockers.length ? failure.blockers : (check.data?.blockers ?? [])
  const view = loadView(check)
  const confirmed = typed.trim().toLowerCase() === CONFIRM_PHRASE

  const submit = async () => {
    if (!confirmed) return
    setBusy(true)
    setFailure(null)
    const result = await requestDeletion({ action: 'delete_me' })
    if (result.ok || result.signedOut) {
      await onDeleted()
      return
    }
    setFailure(result)
    // part of it may have happened: ask again, so the sheet says where things stand
    await check.refetch()
    setBusy(false)
  }

  return (
    <Modal isOpen onClose={busy ? () => {} : onClose} size="sm" title="Delete my account">
      {view === 'loading' ? (
        <Skeleton variant="text" lines={4} />
      ) : view === 'failed' || !check.data ? (
        <Banner
          tone="danger"
          role="alert"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => check.refetch()}>
              Try again
            </Button>
          }
        >
          {/* Paused for lack of signal there is no error to word: it reads as no connection. */}
          {friendlyMessage(check.error ?? new TypeError('Failed to fetch')) /* copy-ok: the browser's own words for no connection, never shown */}
        </Banner>
      ) : blockers.length > 0 ? (
        <div className="space-y-2">
          <p className="text-body font-semibold text-[var(--text-primary)]">Your account cannot be deleted yet.</p>
          <div className="-mx-[16px]">
            {blockers.map((b, i) => (
              <Row key={i} leading={<Icon name="blocked" />} title={blockerText(b)} />
            ))}
          </div>
        </div>
      ) : (
        <SheetForm onSubmit={submit} submitLabel="Delete my account" submitVariant="danger" onCancel={onClose} missing={confirmed ? null : { text: 'Type the words above to confirm.', field: 'delete-account-phrase' }} pending={busy} autoFocusSingleField={false}>
          <div className="space-y-3 text-body text-[var(--text-secondary)]">
            {check.data.deleted ? (
              <p>Your details have already been removed. This finishes closing your sign-in.</p>
            ) : (
              <>
                <p className="font-medium text-[var(--text-primary)]">This cannot be undone.</p>
                <ul className="list-disc space-y-1 pl-6">
                  <li>You will not be able to sign in again.</li>
                  <li>Everywhere other people can see you, your name becomes “Deleted member”.</li>
                  <li>Expenses you paid, your shares and payments stay, so nobody’s balance changes. Receipts attached to those expenses stay too, because others need them. Nothing new can be charged to you.</li>
                  <li>Comments and notes you wrote on trips stay, under that name.</li>
                  <li>You leave every trip that has not finished. Where you are the only organiser and others are on it, make someone else an organiser first, or archive or delete the trip.</li>
                  <li>Your assistant chats, payment details, picture, other uploaded receipts, reminder settings and your own travel entries are deleted.</li>
                  <li>Your answers to open questions are removed, your to-dos are released and invite links you made are switched off.</li>
                </ul>
                <p>You may want to download your data first.</p>
              </>
            )}
          </div>
          {failure && (
            <Banner tone="danger" role="alert">
              {failure.message}
            </Banner>
          )}
          <Input id="delete-account-phrase" label={`Type “${CONFIRM_PHRASE}” to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </SheetForm>
      )}
    </Modal>
  )
}
