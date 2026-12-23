/**
 * "Freeze balances?": the one place "Fewest payments" is chosen. It lists the payments that will be frozen for the choice. The caller works the list out again from
 * fresh data when the button is pressed, and says `changed` when it is no longer this one.
 */
import { useState } from 'react'
import { Banner, Button, Card, Modal, OptionCard, Row } from '../../../../components/ui'
import { FREEZE_LIST_CHANGED, freezeListKey } from './freezeList'
import { formatMoney } from '../../lib/formatMoney'
import type { computeRemainingSuggestions } from '../settleUpLogic'
import { paymentSentence } from './paymentSentence'

type Suggestion = ReturnType<typeof computeRemainingSuggestions>[number]

export interface FreezeStepProps {
  onClose: () => void
  listFor: (fewest: boolean) => Suggestion[]
  currency: string
  viewerId: string | undefined
  nameOf: (userId: string) => string
  freezing: boolean
  /** Why it cannot be frozen any more, if something turned up while this was open. */
  blocked: string | null
  onFreeze: (fewest: boolean, shown: string) => Promise<'changed' | void>
}

/** Mounted only while it is open, so the choice starts at "Fewest payments" each time. */
export function FreezeStep({ onClose, listFor, currency, viewerId, nameOf, freezing, blocked, onFreeze }: FreezeStepProps) {
  const [fewest, setFewest] = useState(true)
  const [changed, setChanged] = useState(false)
  const list = listFor(fewest)
  const choose = (next: boolean) => {
    setFewest(next)
    setChanged(false)
  }
  return (
    <Modal isOpen onClose={freezing ? () => undefined : onClose} title="Freeze balances?" size="sm">
      <div className="space-y-4">
        <div role="radiogroup" aria-label="How people pay" className="space-y-2">
          <OptionCard kind="one" title="Fewest payments" meta="Fewer transfers. Nobody's total changes." selected={fewest} onClick={() => choose(true)} disabled={freezing} />
          <OptionCard kind="one" title="Everyone pays back who paid for them" meta="More transfers, easier to follow." selected={!fewest} onClick={() => choose(false)} disabled={freezing} />
        </div>
        {changed && (
          <Banner tone="warn" role="status">
            {FREEZE_LIST_CHANGED}
          </Banner>
        )}
        <Card noPadding>
          <ul aria-label="Payments to freeze" className="divide-y divide-[var(--border-subtle)]">
            {list.map((t) => {
              const words = paymentSentence(nameOf(t.from), nameOf(t.to), t.from === viewerId, t.to === viewerId, false)
              return (
                <li key={`${t.from}:${t.to}`}>
                  <Row title={`${words.who} ${words.does}`} trailing={formatMoney(t.amount, currency)} />
                </li>
              )
            })}
          </ul>
        </Card>
        {blocked && (
          <p className="text-meta text-[var(--text-muted)]" role="status">
            {blocked}
          </p>
        )}
        <Button
          write
          fullWidth
          isLoading={freezing}
          disabled={freezing || !!blocked || list.length === 0}
          onClick={async () => {
            setChanged(false)
            if ((await onFreeze(fewest, freezeListKey(list, currency))) === 'changed') setChanged(true)
          }}
        >
          Freeze balances
        </Button>
      </div>
    </Modal>
  )
}
