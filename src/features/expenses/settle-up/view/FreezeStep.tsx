/**
 * "Freeze balances?": the one place "Fewest payments" is chosen. It lists the payments that will be frozen for the choice. The caller works the list out again from
 * fresh data when the button is pressed, and says `changed` when it is no longer this one.
 */
import { useEffect, useRef, useState } from 'react'
import { Badge, Banner, Button, Card, Modal, OptionCard, Row } from '../../../../components/ui'
import { FREEZE_LIST_CHANGED, freezeListKey } from './freezeList'
import { formatMoney } from '../../lib/formatMoney'
import { fromMinorUnits, toMinorUnits } from '../../../../lib/money/minorUnits'
import { useHoldFocus } from '../../lib/focus'
import type { computeRemainingSuggestions } from '../settleUpLogic'
import { paymentSentence } from './paymentSentence'
import { listedWaits, sentTo, yoursWaits } from '../../lib/heldWords'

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
  /** Who owes only because of money not yet confirmed (`heldPayers`): their line is listed as ever, and nothing tells them to pay it. */
  held?: ReadonlySet<string>
  /** The trip's payments: whose money a held person has to confirm. */
  settlements?: Parameters<typeof sentTo>[0]
}

/** Mounted only while it is open, so the choice starts at "Fewest payments" each time. */
export function FreezeStep({ onClose, listFor, currency, viewerId, nameOf, freezing, blocked, onFreeze, held, settlements = [] }: FreezeStepProps) {
  const [fewest, setFewest] = useState(true)
  const [changed, setChanged] = useState(false)
  const holdFocus = useHoldFocus()
  const list = listFor(fewest)
  const same = freezeListKey(listFor(true), currency) === freezeListKey(listFor(false), currency)
  // what the list held before it changed under the reader: the rows that are new or different are marked
  const before = useRef<Map<string, number> | null>(null)
  /** "2 payments. You get £100.00." (142 6.2): each choice says its own result. */
  const result = (choice: boolean) => {
    const rows = listFor(choice)
    const sum = (mine: Suggestion[]) => fromMinorUnits(mine.reduce((t, r) => t + toMinorUnits(r.amount, currency), 0), currency)
    const get = rows.filter((r) => r.to === viewerId)
    const pay = rows.filter((r) => r.from === viewerId)
    const paying = () => (viewerId && held?.has(viewerId) ? ` ${yoursWaits(formatMoney(sum(pay), currency), viewerId, sentTo(settlements, viewerId), nameOf)}` : ` You pay ${formatMoney(sum(pay), currency)}.`)
    const mine = get.length > 0 ? ` You get ${formatMoney(sum(get), currency)}.` : pay.length > 0 ? paying() : ''
    return `${rows.length} ${rows.length === 1 ? 'payment' : 'payments'}.${mine}`
  }
  const markOf = (t: Suggestion) => {
    if (!changed || !before.current) return null
    const was = before.current.get(`${t.from}>${t.to}`)
    return was === undefined ? 'New' : was !== toMinorUnits(t.amount, currency) ? 'Changed' : null
  }
  const option = (choice: boolean, title: string, words: string) => (
    <OptionCard
      kind="one"
      title={title}
      meta={
        <>
          <span className="block">{words}</span>
          <span className="block">{result(choice)}</span>
        </>
      }
      selected={fewest === choice}
      onClick={() => choose(choice)}
      disabled={freezing}
    />
  )
  const group = useRef<HTMLDivElement>(null)
  useEffect(() => {
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]').forEach((radio) => (radio.tabIndex = radio.getAttribute('aria-checked') === 'true' ? 0 : -1))
  }, [fewest])
  const choose = (next: boolean) => {
    setFewest(next)
    setChanged(false)
  }
  return (
    <Modal isOpen onClose={freezing ? () => undefined : onClose} title="Freeze balances?" size="sm">
      <div ref={holdFocus} className="space-y-4">
        <p className="text-body text-[var(--text-secondary)]">While balances are frozen, nobody can add or change an expense. You can unfreeze them again.</p>
        {!same && (
          <div
            ref={group}
            role="radiogroup"
            aria-label="How people pay"
            className="space-y-2"
            // one Tab stop, and the arrows move the choice, as a radio group does
            onKeyDown={(e) => {
              if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key) || freezing) return
              e.preventDefault()
              choose(!fewest)
              group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[fewest ? 1 : 0]?.focus()
            }}
          >
            {option(true, 'Fewest payments', "Some people pay somebody who didn't pay for them. Nobody's total changes.")}
            {option(false, 'Everyone pays back who paid for them', `Each person pays whoever paid for them. Easier to follow.${listFor(false).length > listFor(true).length ? ' More payments.' : ''}`)}
          </div>
        )}
        {changed && (
          <Banner tone="warn" role="status">
            {FREEZE_LIST_CHANGED}
          </Banner>
        )}
        {!same && <h3 className="text-body font-semibold text-[var(--text-primary)]">{fewest ? 'Fewest payments' : 'Everyone pays back who paid for them'}</h3>}
        <Card noPadding>
          <ul aria-label="Payments to freeze" className="divide-y divide-[var(--border-subtle)]">
            {list.map((t) => {
              const words = paymentSentence(nameOf(t.from), nameOf(t.to), t.from === viewerId, t.to === viewerId, false)
              const waits = held?.has(t.from) ? listedWaits(t.from, sentTo(settlements, t.from), viewerId, nameOf) : null
              const mark = markOf(t)
              return (
                <li key={`${t.from}:${t.to}`}>
                  <Row
                    title={waits && t.from === viewerId ? `Your payment to ${nameOf(t.to)}` : `${words.who} ${words.does}`}
                    trailing={formatMoney(t.amount, currency)}
                    meta={
                      waits || mark ? (
                        <>
                          {waits && <span className="block">{waits}</span>}
                          {mark && <Badge variant="warning" size="sm">{mark}</Badge>}
                        </>
                      ) : undefined
                    }
                  />
                </li>
              )
            })}
          </ul>
        </Card>
        <Button
          write
          fullWidth
          isLoading={freezing}
          blocked={blocked ? { text: blocked } : null}
          disabled={freezing || list.length === 0}
          onClick={async () => {
            setChanged(false)
            before.current = new Map(list.map((t) => [`${t.from}>${t.to}`, toMinorUnits(t.amount, currency)]))
            if ((await onFreeze(fewest, freezeListKey(list, currency))) === 'changed') setChanged(true)
          }}
        >
          Freeze balances
        </Button>
      </div>
    </Modal>
  )
}
