import { loadView } from '../../../lib/queries/loadView'
import { saveOtherPaymentDetails, savePaymentHandles } from './paymentWrites'
import { assertRowsAffected } from '../../../lib/queries/assertRowsAffected'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal, Button, Icon, Input, SheetForm, TextArea, Skeleton, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { type PaymentRail } from './paymentDetails'
import { checkHandleForm, formatSortCode, HANDLE_KEYS, type HandleKey, type PaymentHandles } from './pay/handles'
import { fetchPayees, PAYEES_KEY, type Payee } from './pay/usePayees'
import { buildOtherPaymentDetails } from './paymentPayloads'

export interface PaymentDetailsSheetProps {
  isOpen: boolean
  onClose: () => void
}

const FIELDS: { key: HandleKey; label: string; placeholder: string; inputMode?: 'numeric' | 'email'; hint?: string }[] = [
  { key: 'monzo', label: 'Monzo.me username', placeholder: 'e.g. samjones' },
  { key: 'paypal', label: 'PayPal.Me username', placeholder: 'e.g. samjones' },
  { key: 'revolut', label: 'Revolut Revtag', placeholder: 'e.g. @samj' },
  { key: 'wise', label: 'Wise email or link', placeholder: 'you@example.com or https://wise.com/pay/…' },
  { key: 'uk_account_name', label: 'UK bank: name on the account', placeholder: 'e.g. Sam Jones' },
  { key: 'uk_sort_code', label: 'UK bank: sort code', placeholder: '12-34-56', inputMode: 'numeric' },
  { key: 'uk_account_number', label: 'UK bank: account number', placeholder: '12345678', inputMode: 'numeric' },
  { key: 'fps_id', label: 'Hong Kong FPS ID, phone or email', placeholder: 'e.g. 1234567' },
  { key: 'fps_name', label: 'FPS: name the payer should see', placeholder: 'e.g. Chan Tai Man' },
  { key: 'payme_link', label: 'PayMe link', placeholder: 'https://payme.hsbc.com.hk/…' },
]

/** "How you'd like to be paid": structured handles (payment_handles) plus the older free-text methods and note (users.payment_details). Opened from Profile and Settle up. */
export function PaymentDetailsSheet({ isOpen, onClose }: PaymentDetailsSheetProps) {
  const { user } = useAuth()
  const userId = user?.id
  // Read fresh on every opening, so the form never starts from (and then saves back) an old copy.
  const query = useQuery({
    queryKey: [PAYEES_KEY, 'mine', userId],
    queryFn: async () => (await fetchPayees([userId as string]))[userId as string],
    enabled: isOpen && !!userId,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const { data, refetch } = query

  if (!isOpen) return null
  if (data && userId) return <Form userId={userId} saved={data} onClose={onClose} />
  return (
    <Modal isOpen onClose={onClose} title="How you'd like to be paid" size="sm">
      {loadView(query) === 'failed' ? (
        <div className="space-y-3">
          <p className="text-body text-[var(--text-secondary)]">Your payment details couldn't be loaded.</p>
          <Button variant="secondary" fullWidth onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <Skeleton variant="list" lines={4} />
      )}
    </Modal>
  )
}

function Form({ userId, saved, onClose }: { userId: string; saved: Payee; onClose: () => void }) {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const initial = useRef({
    fields: { ...saved.handles, ...(saved.handles.uk_sort_code ? { uk_sort_code: formatSortCode(saved.handles.uk_sort_code) } : {}) } as PaymentHandles,
    rails: saved.other.rails,
    notes: saved.other.notes ?? '',
  })
  const [fields, setFields] = useState<PaymentHandles>(initial.current.fields)
  const [rails, setRails] = useState<PaymentRail[]>(initial.current.rails)
  const [notes, setNotes] = useState(initial.current.notes)
  const [errors, setErrors] = useState<Partial<Record<HandleKey, string>>>({})
  const [isSaving, setIsSaving] = useState(false)
  const submitting = useRef(false)
  const firstError = useRef<HTMLDivElement>(null)

  const handlesDirty = HANDLE_KEYS.some((k) => (fields[k] ?? '') !== (initial.current.fields[k] ?? ''))
  const otherDirty = JSON.stringify(rails) !== JSON.stringify(initial.current.rails) || notes !== initial.current.notes
  const { confirmClose, guardProps } = useUnsavedChangesGuard(handlesDirty || otherDirty)
  const handleClose = () => confirmClose(onClose)

  useEffect(() => {
    if (Object.keys(errors).length > 0) firstError.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus()
  }, [errors])

  const updateRail = (index: number, patch: Partial<PaymentRail>) => setRails((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))

  const handleSave = async () => {
    if (submitting.current) return
    const check = checkHandleForm(fields)
    setErrors(check.errors)
    if (Object.keys(check.errors).length > 0) return
    submitting.current = true
    setIsSaving(true)
    try {
      // Only what changed is written: every write of either tells the people who pay you that your details changed.
      if (handlesDirty) {
        const { error } = await savePaymentHandles(check.handles)
        if (error) throw error
      }
      if (otherDirty) {
        const payload = buildOtherPaymentDetails(rails, notes)
        const { data, error } = await saveOtherPaymentDetails(userId, payload)
        if (error) throw error
        // a write row security turns away answers with no error and no rows
        assertRowsAffected(data, "Your payment details couldn't be saved. Reload the page and try again.")
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.currentUser(userId) })
      queryClient.invalidateQueries({ queryKey: [PAYEES_KEY] })
      showToast({ type: 'success', message: 'Payment details saved' })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save", description: friendlyMessage(err) })
    } finally {
      submitting.current = false
      setIsSaving(false)
    }
  }

  return (
    <Modal isOpen onClose={handleClose} title="How you'd like to be paid" size="sm">
      <div ref={firstError}>
      <SheetForm onSubmit={handleSave} submitLabel="Save" pending={isSaving}>
        <p className="text-body text-[var(--text-secondary)]">
          All optional. Only people on a trip with you can see these, and they&apos;re told when you change them. Money goes straight to you, never through this app.
        </p>

        {FIELDS.map((f) => (
          <Input
            key={f.key}
            label={f.label}
            placeholder={f.placeholder}
            inputMode={f.inputMode}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={260}
            value={fields[f.key] ?? ''}
            error={errors[f.key]}
            onChange={(e) => {
              setFields((prev) => ({ ...prev, [f.key]: e.target.value }))
              setErrors((prev) => ({ ...prev, [f.key]: undefined }))
            }}
          />
        ))}

        <div className="space-y-2">
          <p className="text-meta font-semibold text-[var(--text-secondary)]">Other ways to pay you</p>
          {rails.map((rail, i) => (
            <div key={i}>
              <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-end gap-2">
                <Input label={i === 0 ? 'Method' : undefined} aria-label="Method" placeholder="e.g. PayNow" maxLength={60} value={rail.label} onChange={(e) => updateRail(i, { label: e.target.value })} />
                <Input label={i === 0 ? 'Handle / details' : undefined} aria-label="Handle or details" placeholder="Handle or account" maxLength={200} value={rail.value} onChange={(e) => updateRail(i, { value: e.target.value })} />
              </div>
              <div className="mt-2 flex justify-end">
                <Button type="button" variant="quiet" size="sm" onClick={() => setRails((prev) => prev.filter((_, x) => x !== i))}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <Button variant="secondary" size="sm" leftIcon={<Icon name="add" size={20} />} onClick={() => setRails((prev) => [...prev, { label: '', value: '' }])}>
            Add another way
          </Button>
        </div>

        <TextArea label="Anything else (optional)" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Cash is fine" />

      </SheetForm>
      </div>

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
