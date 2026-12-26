/** The suggested payments while balances are not frozen: sentences, with what I can do about each one under it. */
import { Button, Row, UserAvatar } from '../../../../components/ui'
import type { Blocked } from '../../../../components/ui/blocked'
import { SAVING_PAYMENT } from '../../../../lib/queries/moneySaving'
import { toMinorUnits } from '../../../../lib/money/minorUnits'
import { formatMoney } from '../../lib/formatMoney'
import type { computeRemainingSuggestions } from '../settleUpLogic'
import type { PaymentContext } from './PaymentCard'
import { paymentSentence } from './paymentSentence'
import { DoubledPayment } from './DoubledPayment'
import { StickyPayee } from './StickyPayee'
import { PayButton } from '../pay/PayButton'
import { holdWords } from '../../../../lib/money/positionWords'
import type { PayPermit } from '../../../../lib/money/payGate'

type Suggestion = ReturnType<typeof computeRemainingSuggestions>[number]

export interface SuggestedRowsProps {
  suggested: Suggestion[]
  context: PaymentContext
  /** "I've paid this" under each of mine; null while it is not offered (archived). */
  onPaid?: ((t: Suggestion) => void) | null
  /** A payment is being recorded: "I've paid this" waits. */
  saving?: boolean
  /** "I've paid this" on the first row that offers it is the screen's one filled button. */
  filled?: boolean
  /** "Send a reminder" under each one owed to me. */
  onRemind?: (t: Suggestion, permit: PayPermit) => void
  /** Why a reminder cannot be written yet. */
  remindBlocked?: Blocked | null
}

/** "Send a reminder", or what has to be answered before anybody is chased. */
function Reminder({ wait, blocked, onRemind }: { wait: { line: string | null } | null; blocked?: Blocked | null; onRemind: () => void }) {
  if (wait) return wait.line ? <p className="px-4 pb-3 text-meta text-[var(--text-secondary)]">{wait.line}</p> : null
  return (
    <div className="px-4 pb-3">
      <Button variant="quiet" blocked={blocked} onClick={onRemind}>
        Send a reminder
      </Button>
    </div>
  )
}

/** My own payments first (they are what I can act on), then those owed to me. */
const mineFirst = (suggested: Suggestion[], viewerId: string | undefined) =>
  [...suggested].sort((a, b) => Number(b.from === viewerId) - Number(a.from === viewerId) || Number(b.to === viewerId) - Number(a.to === viewerId) || b.amount - a.amount)

export function SuggestedRows({ suggested, context: c, onPaid, saving = false, filled, onRemind, remindBlocked }: SuggestedRowsProps) {
  const ordered = mineFirst(suggested, c.viewerId)
  const firstToPay = ordered.find((t) => t.from === c.viewerId && c.gateOf(t.from).kind === 'pay')
  return (
    <>
      {ordered.map((t) => {
        const fromMe = t.from === c.viewerId
        const toMe = t.to === c.viewerId
        const person = fromMe ? { id: t.to, name: t.toName } : { id: t.from, name: t.fromName }
        const words = paymentSentence(t.fromName, t.toName, fromMe, toMe, false)
        const gate = c.gateOf(t.from)
        const held = gate.kind === 'onHold'
        return (
          <div key={`${t.from}:${t.to}`}>
            <StickyPayee stick={fromMe && !held}>
              <Row leading={<UserAvatar avatarData={c.avatarOf(person.id)} size="sm" alt="" />} title={words.who} meta={words.does} trailing={formatMoney(t.amount, c.baseCurrency)} />
            </StickyPayee>
            {held && (
              <div className="px-4 pb-3">
                <DoubledPayment words={holdWords(gate.hold, t.from, c.viewerId, c.firstName)} />
              </div>
            )}
            {fromMe && gate.kind === 'pay' && (
              <div className="space-y-2 px-4 pb-3 empty:hidden">
                {c.payPanel(t.to, toMinorUnits(t.amount, c.baseCurrency), c.baseCurrency, null, gate)}
                {onPaid && (
                  <PayButton permit={gate} write fullWidth variant={filled && t === firstToPay ? 'primary' : 'secondary'} isLoading={saving} onClick={() => onPaid(t)}>
                    I&apos;ve paid this
                    {saving && <span className="sr-only"> {SAVING_PAYMENT}</span>}
                  </PayButton>
                )}
              </div>
            )}
            {/* somebody is reminded only where the gate would ask them to pay */}
            {toMe && gate.kind === 'pay' && onRemind && (
              <Reminder wait={c.holdReminder(t.from)} blocked={remindBlocked} onRemind={() => onRemind(t, gate)} />
            )}
          </div>
        )
      })}
    </>
  )
}
