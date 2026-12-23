import { Icon, Row, type RowProps } from '../../../components/ui'
import { useReceiptPicture, type ReceiptPicture } from '../lib/useReceiptPicture'

/** Neither a picture nor on its way to being one: the link or the drawing failed, or it has taken too long. */
const couldNotDraw = (p: ReceiptPicture) => !p.isPdf && (p.failed || (p.slow && !p.loaded))

/**
 * A 48px picture of a saved receipt, for the row that opens it. Empty while it loads; the receipt icon for a PDF or a picture that cannot be shown.
 * It says nothing to a screen reader: the row's words do.
 */
export function ReceiptPreview({ picture }: { picture: ReceiptPicture }) {
  const { url, isPdf, failed, loaded, onLoad, onError } = picture
  return (
    <span
      data-receipt-preview={isPdf ? 'pdf' : couldNotDraw(picture) ? 'failed' : loaded ? 'picture' : 'loading'}
      className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-control border border-[var(--border-subtle)] bg-[var(--surface-sunken)] text-[var(--text-muted)]"
    >
      {(isPdf || couldNotDraw(picture)) && <Icon name="receipt" />}
      {/* Kept while merely slow, so that it can still arrive, over the icon. */}
      {!isPdf && !failed && url && <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" onLoad={onLoad} onError={onError} />}
    </span>
  )
}

export interface ReceiptRowProps extends Omit<RowProps, 'title' | 'leading' | 'meta'> {
  /** Storage path (expenses.receipt_url). */
  path: string
  /** The row's second line when there is nothing to say about the file itself. */
  meta?: string
  /** A second line that matters more than anything about the file (what removing it would take with it). */
  warning?: string
}

/** The "View receipt" row of a saved receipt, with its picture. The whole row is one target in every state; the picture is not a second button. */
export function ReceiptRow({ path, meta, warning, ...row }: ReceiptRowProps) {
  const picture = useReceiptPicture(path)
  const about = picture.isPdf ? 'PDF' : couldNotDraw(picture) ? 'Couldn’t load the picture' : meta
  return <Row {...row} title="View receipt" leading={<ReceiptPreview picture={picture} />} meta={warning ?? about} />
}
