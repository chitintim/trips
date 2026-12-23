import { Disclosure } from '../../components/ui'
import { formatDeadlineDay, LEFTOVER_RULE, replyByLine } from './receiptFormat'

/**
 * How a receipt is settled, said once: the short rule, and behind a tap the exact reply-by time and the full wording.
 * The same on the claim page and on the public page behind the email link.
 */
export function SharingRule({ deadline, tripZone }: { deadline: string; tripZone?: string | null }) {
  return (
    <div>
      <p className="text-body font-semibold text-[var(--text-primary)]">{`Tap what you had, then "That's everything". On ${formatDeadlineDay(deadline)}, what's left is shared out.`}</p>
      <div className="[&>div>button]:px-0">
        <Disclosure title="How sharing works">
          <div className="space-y-2 pb-2">
            <p className="text-body text-[var(--text-primary)]">{replyByLine(deadline, undefined, tripZone)}</p>
            <p className="text-body text-[var(--text-secondary)]">{LEFTOVER_RULE}</p>
          </div>
        </Disclosure>
      </div>
    </div>
  )
}
