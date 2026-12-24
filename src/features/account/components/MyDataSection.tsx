import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banner, Button, Card, Icon, Modal, Row } from '../../../components/ui'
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
  const [downloadOpen, setDownloadOpen] = useState(false)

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
    <section className="space-y-4" aria-label="Your data and account">
      {unfinished && (
        <Banner
          tone="danger"
          role="alert"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteOpen(true)}>
              {state.data?.deleted ? 'Finish deleting' : 'Try again'}
            </Button>
          }
        >
          {state.data?.deleted
            ? 'Your account deletion did not finish. Your details have been removed, but your sign-in is still open.'
            : 'Your account deletion did not finish. Nothing has been removed yet.'}
        </Banner>
      )}
      <Card noPadding>
        <Row leading={<Icon name="download" />} title="Download my data" aria-haspopup="dialog" onClick={() => setDownloadOpen(true)} />
        <Row
          leading={<Icon name="delete" />}
          title={<span className="text-[var(--text-danger)]">Delete my account</span>}
          aria-haspopup="dialog"
          onClick={() => setDeleteOpen(true)}
        />
      </Card>
      {downloadOpen && (
        <Modal
          isOpen
          onClose={() => setDownloadOpen(false)}
          size="sm"
          title="Download my data"
          footer={
            <Button type="button" variant="primary" fullWidth onClick={download} isLoading={busy}>
              Download my data
            </Button>
          }
        >
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">
              One file with your profile, trips, replies, expenses, payments, answers, to-dos, travel, notes, assistant chat and drafts, reminders and links to the pictures, receipts and booking files you uploaded (receipt and booking links work for 7 days).
            </p>
            {error && <Banner tone="danger" role="alert">{error}</Banner>}
            {data && (
              <div role="status" className="space-y-2">
                <p className="text-body font-medium text-[var(--text-success)]">Your file has been downloaded.</p>
                {spreadsheets.length > 0 && (
                  <div className="-mx-[16px]">
                    {spreadsheets.map((t, i) => (
                      <Row
                        key={`${t.name}-${i}`}
                        leading={<Icon name="file" />}
                        title={`Spreadsheet for ${t.name}`}
                        chevron={false}
                        onClick={() => downloadCsv(`trips-${fileName(t.name)}.csv`, tripCsv(t))}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
      {deleteOpen && <DeleteAccountSheet onClose={closeDelete} />}
    </section>
  )
}
