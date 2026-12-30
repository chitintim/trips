import { useState } from 'react'
import { Modal, Button, Skeleton } from '../../../components/ui'
import { useReceiptPicture } from '../lib/useReceiptPicture'
import { getReceiptUrl } from '../../../lib/receiptUpload'

export interface ReceiptLightboxProps {
  /** Storage path (expenses.receipt_url), NOT a signed URL -- this component fetches its own via getReceiptUrl. */
  path: string
  title?: string
  onClose: () => void
}

/**
 * Full-screen receipt preview + download, shared across every surface a
 * receipt can appear (expense card, editor, claim page, my-spending
 * gallery) so there's exactly one lightbox implementation instead of N
 * near-duplicates. Handles PDFs (via iframe) as well as images.
 *
 * Download uses fetch->blob->object-URL rather than a plain `<a download>`
 * pointed at the signed URL directly: Supabase signed URLs are
 * cross-origin from the app's own domain, and a handful of browsers
 * (notably Safari) ignore the `download` attribute on cross-origin links
 * and just navigate/open the file instead of saving it. Fetching the
 * bytes and creating a same-origin `blob:` URL makes `download` reliable
 * everywhere. If the fetch fails the sheet says so and offers another go,
 * with a new link (the old one may have run out). A signed link is never
 * handed to a new tab or window.
 */
export function ReceiptLightbox({ path, title, onClose }: ReceiptLightboxProps) {
  const { url, isPdf, failed, slow, onError, retry } = useReceiptPicture(path)
  const [downloading, setDownloading] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  // A picture that is slow is left to arrive; with no link at all after the wait there is nothing to wait for.
  const broken = failed || (slow && !url)

  const fileName = path.split('/').pop() || 'receipt'

  const handleDownload = async () => {
    if (!url) return
    setDownloading(true)
    setDownloadFailed(false)
    try {
      // After a failure a new link is asked for.
      const response = await fetch(downloadFailed ? await getReceiptUrl(path, { fresh: true }) : url)
      if (!response.ok) throw new Error(`fetch failed: ${response.status}`)
      const blob = await response.blob()
      const blobUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = fileName
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(blobUrl)
    } catch {
      setDownloadFailed(true)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Modal isOpen onClose={onClose} title={title || 'Receipt'} size="lg">
      <div className="space-y-3">
        {broken ? (
          <div className="space-y-3">
            <p role="alert" className="text-body text-[var(--text-secondary)]">
              Couldn't load the receipt.
            </p>
            <Button variant="secondary" size="sm" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : url ? (
          isPdf ? (
            <iframe
              src={url}
              title={title || 'Receipt'}
              className="w-full h-[70vh] rounded-control border border-[var(--border-subtle)]"
            />
          ) : (
            <img src={url} alt={title || 'Receipt'} className="w-full h-auto rounded-control" onError={onError} />
          )
        ) : (
          <Skeleton variant="card" style={{ height: 'auto', aspectRatio: '1' }} />
        )}
        {downloadFailed && (
          <p role="alert" className="text-body text-[var(--text-secondary)]">
            Couldn't download the receipt. Check your connection and try again.
          </p>
        )}
        <Button variant="secondary" size="sm" onClick={handleDownload} disabled={!url} isLoading={downloading}>
          {downloadFailed ? 'Try download again' : 'Download'}
        </Button>
      </div>
    </Modal>
  )
}
