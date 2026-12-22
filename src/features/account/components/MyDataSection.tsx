import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { collectMyData, downloadJson, fileName, tripCsv, type MyData } from '../lib/myData'
import { downloadCsv } from '../../expenses/lib/csvExport'
import { DeleteAccountSheet } from './DeleteAccountSheet'
import { checkAccountDeletion } from '../lib/accountApi'

/** Profile: "Download my data" and "Delete my account". */
export function MyDataSection({ userId }: { userId: string }) {
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<MyData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  // a deletion that stopped half way is said here, with the way to finish it; if this cannot be read, nothing is shown
  const state = useQuery({ queryKey: ['account-deletion-state', userId], queryFn: checkAccountDeletion, staleTime: 0, retry: false })
  const unfinished = !!state.data && (state.data.deleted || !!state.data.in_progress)

  const closeDelete = () => {
    setDeleteOpen(false)
    void state.refetch()
  }

  const download = async () => {
    setBusy(true)
    setError(null)
    try {
      const collected = await collectMyData(userId)
      setData(collected)
      downloadJson(`trips-my-data-${collected.about.made_at.slice(0, 10)}.json`, collected)
    } catch (e) {
      setError(friendlyMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const spreadsheets = data?.trips.filter((t) => t.expenses.length || t.payments.length) ?? []

  return (
    <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4" aria-label="Your data and account">
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">Your data and account</h3>
      {unfinished && (
        <div role="alert" className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3 text-sm text-[var(--text-danger-on-soft)]">
          <p>
            {state.data?.deleted
              ? 'Your account deletion did not finish. Your details have been removed, but your sign-in is still open.'
              : 'Your account deletion did not finish. Nothing has been removed yet.'}
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteOpen(true)}>
            {state.data?.deleted ? 'Finish deleting' : 'Try again'}
          </Button>
        </div>
      )}
      <p className="text-xs text-[var(--text-muted)]">
        One file with your profile, trips, replies, expenses, payments, answers, to-dos, travel, notes, assistant chat and drafts, reminders and links to the pictures and receipts you uploaded (receipt links work for 7 days).
      </p>
      {error && <p role="alert" className="text-sm text-[var(--text-danger-on-soft)]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={download} isLoading={busy}>
          Download my data
        </Button>
        <Button type="button" variant="ghost" onClick={() => setDeleteOpen(true)}>
          Delete my account
        </Button>
      </div>
      {data && (
        <div role="status" className="text-sm text-[var(--text-secondary)]">
          <p>Your file has been downloaded.</p>
          {spreadsheets.length > 0 && (
            <ul className="mt-2 space-y-1">
              {spreadsheets.map((t, i) => (
                <li key={`${t.name}-${i}`}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => downloadCsv(`trips-${fileName(t.name)}.csv`, tripCsv(t))}>
                    Spreadsheet for {t.name}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {deleteOpen && <DeleteAccountSheet onClose={closeDelete} />}
    </section>
  )
}
