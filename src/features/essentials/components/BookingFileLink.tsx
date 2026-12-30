import { useState } from 'react'
import { Button } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useBookingFiles, type BookingFile } from '../../../lib/queries/useBookingFile'

const LINK =
  'inline-flex min-h-11 items-center rounded-control text-body font-semibold text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]'

/** The ticket or voucher kept with a booking: a stored image or PDF, or an old web link. Nothing is drawn where it cannot be opened. */
export function BookingFileLink({ tripId, file, link }: { tripId: string; file: BookingFile | null; link: string | null }) {
  const { available, open } = useBookingFiles(tripId)
  const [shown, setShown] = useState<{ path: string; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  if (link) {
    return (
      <a className={LINK} href={link} target="_blank" rel="noopener noreferrer">
        Open the booking’s link
      </a>
    )
  }
  if (!file || !available) return null

  const load = async () => {
    setBusy(true)
    setFailed(null)
    try {
      setShown({ path: file.path, url: await open(file.path) })
    } catch (err) {
      setFailed(friendlyMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const url = shown?.path === file.path ? shown.url : null

  return (
    <div>
      {!url && (
        <Button variant="secondary" size="sm" isLoading={busy} onClick={load}>
          {failed ? 'Try the file again' : file.isPdf ? 'Get the PDF' : 'Show the file'}
        </Button>
      )}
      {url && file.isPdf && (
        <a className={LINK} href={url} target="_blank" rel="noopener noreferrer">
          Open the PDF
        </a>
      )}
      {url && !file.isPdf && <img src={url} alt="The booking’s file" className="max-w-full rounded-control" />}
      {failed && (
        <p role="alert" className="mt-2 text-meta text-[var(--text-danger)]">
          {failed}
        </p>
      )}
    </div>
  )
}
