import { useState } from 'react'
import { EmptyState, Icon } from '../../../components/ui'
import { useReceiptPicture } from '../lib/useReceiptPicture'
import { ReceiptLightbox } from '../components/ReceiptLightbox'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

export interface ReceiptGalleryProps {
  expenses: ExpenseWithDetails[]
}

/** Receipt gallery with lightbox (plan §7/§10 #7), signed URLs via getReceiptUrl. */
export function ReceiptGallery({ expenses }: ReceiptGalleryProps) {
  const withReceipts = expenses.filter((e) => !!e.receipt_url)
  const [lightboxExpense, setLightboxExpense] = useState<ExpenseWithDetails | null>(null)

  if (withReceipts.length === 0) {
    return <EmptyState compact icon={<Icon name="receipt" />} title="No receipts uploaded yet" description="Receipts you attach to expenses show up here." />
  }

  return (
    <>
      <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2 items-start">
        {withReceipts.map((expense) => (
          <li key={expense.id} className="min-w-0">
            <ReceiptTile expense={expense} onOpen={() => setLightboxExpense(expense)} />
          </li>
        ))}
      </ul>

      {lightboxExpense && (
        <ReceiptLightbox
          path={lightboxExpense.receipt_url!}
          title={lightboxExpense.description}
          onClose={() => setLightboxExpense(null)}
        />
      )}
    </>
  )
}

/**
 * One receipt: a picture of it (a PDF shows the receipt icon: a browser cannot be relied on to draw one in an image) with the expense's name under it.
 * A file that cannot be fetched keeps its tile and name and says so; a tap tries again.
 */
function ReceiptTile({ expense, onOpen }: { expense: ExpenseWithDetails; onOpen: () => void }) {
  const { url, isPdf, failed: broken, slow, onError, retry } = useReceiptPicture(expense.receipt_url!)
  const failed = broken || (slow && !url)

  return (
    <button
      type="button"
      onClick={failed ? retry : onOpen}
      className="flex w-full flex-col gap-1 rounded-control text-left focus-visible:outline-2 focus-visible:outline-[var(--action)]"
    >
      <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-control border border-[var(--border-subtle)] bg-[var(--surface-sunken)] text-[var(--text-muted)]">
        {failed ? (
          <span className="px-2 text-center text-meta">Couldn't load. Tap to try again</span>
        ) : isPdf ? (
          <Icon name="receipt" />
        ) : url ? (
          // The name is under the picture, so the picture says nothing more.
          <img src={url} alt="" className="h-full w-full object-cover" onError={onError} />
        ) : (
          <span className="h-full w-full animate-pulse" />
        )}
      </span>
      <span className="block w-full break-words text-meta text-[var(--text-primary)]">{expense.description}</span>
    </button>
  )
}
