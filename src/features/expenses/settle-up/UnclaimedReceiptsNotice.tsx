import { Link } from 'react-router-dom'
import { Banner } from '../../../components/ui'
import type { ReceiptClaimStatus } from '../lib/balances'
import { NOTICE_MANAGER_LIVE, NOTICE_PAYER_LIVE, NOTICE_TITLE, notClaimedLine } from './unclaimedReceipts'

interface Props {
  receipts: ReceiptClaimStatus[]
  /** People who can manage the trip see the manager wording; a payer sees the payer's. */
  canManageTrip: boolean
  className?: string
}

/** Settle up: receipts with items nobody has claimed (managers see all, payers their own). Links to each claim page. */
export function UnclaimedReceiptsNotice({ receipts, canManageTrip, className }: Props) {
  if (receipts.length === 0) return null
  const advice = canManageTrip ? NOTICE_MANAGER_LIVE : NOTICE_PAYER_LIVE
  return (
    <div id="unclaimed-receipts" className={className}>
      <Banner tone="warn" title={NOTICE_TITLE}>
        {/* 8px between two receipts to open. */}
        <ul className="space-y-2">
          {receipts.map((r) => (
            <li key={r.expenseId}>
              {r.claimCode ? (
                <Link
                  to={`/claim/${r.claimCode}`} // copy-ok: a route, not words
                  className="inline-flex min-h-11 items-center font-semibold text-[var(--text-action)] underline"
                >
                  {notClaimedLine(r)}
                </Link>
              ) : (
                notClaimedLine(r)
              )}
            </li>
          ))}
        </ul>
        <p className="text-body text-[var(--text-secondary)]" role="status">
          {advice}
        </p>
      </Banner>
    </div>
  )
}
