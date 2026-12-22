/** Debts from other trips: the ones already folded into this trip, and the ones an organiser could fold in. */
import { Badge, Button, Card, Disclosure, Row, Section } from '../../../../components/ui'
import type { SettlementCarryover } from '../../../../lib/queries/useSettlements'
import type { partitionCarryovers } from '../../lib/balances'
import { formatMoney } from '../../lib/formatMoney'
import { carryoverCandidateLine, carryoverSentence } from '../freezeRefusals'
import type { useCarryoverCandidates } from '../useCarryoverCandidates'

type Candidate = NonNullable<ReturnType<typeof useCarryoverCandidates>['data']>[number]

export function CarriedOver({
  carryovers,
  excluded,
  viewerId,
  nameOf,
}: {
  carryovers: SettlementCarryover[]
  excluded: ReturnType<typeof partitionCarryovers>
  viewerId: string | undefined
  nameOf: (id: string) => string
}) {
  if (carryovers.length === 0) return null
  const excludedIds = new Set([...excluded.excludedCurrency, ...excluded.excludedParticipant].map((c) => c.id))
  const count = excluded.excludedCurrency.length + excluded.excludedParticipant.length
  return (
    <Section title="Carried over from other trips">
      <Card noPadding>
        {carryovers.map((c) => (
          <Row
            key={c.id}
            title={carryoverSentence(viewerId, c.from_user_id, c.to_user_id, nameOf)}
            meta={
              excludedIds.has(c.id) ? (
                <Badge variant="warning" size="sm">
                  not included
                </Badge>
              ) : undefined
            }
            trailing={formatMoney(c.amount, c.currency)}
          />
        ))}
      </Card>
      <p className="pt-2 text-meta text-[var(--text-muted)]">
        {count > 0
          ? `${count} carryover${count === 1 ? " isn't" : "s aren't"} included in the balances above (${[
              excluded.excludedCurrency.length > 0 ? 'different currency' : '',
              excluded.excludedParticipant.length > 0 ? 'a person involved is no longer on this trip' : '',
            ]
              .filter(Boolean)
              .join('; ')})`
          : 'Included in the balances and suggested payments above.'}
      </p>
    </Section>
  )
}

export function OtherTripsDisclosure({
  candidates,
  canFold,
  folding,
  onFold,
}: {
  candidates: Candidate[]
  canFold: boolean
  folding: boolean
  onFold: (candidate: Candidate) => void
}) {
  return (
    <div className="border-t border-[var(--border-subtle)]">
      <Disclosure title="Unsettled from other trips" meta={`${candidates.length} ${candidates.length === 1 ? 'balance' : 'balances'} you can fold in`}>
        <p className="px-4 pb-2 text-meta text-[var(--text-muted)]">
          Balances left over on earlier trips. They are not part of this trip&apos;s balances or to-dos unless you fold them in.
        </p>
        {candidates.map((c) => (
          <Row
            key={`${c.sourceTripId}:${c.otherUserId}:${c.currency}`}
            title={`${c.otherUserName} · ${c.sourceTripName}`}
            meta={
              <>
                {carryoverCandidateLine(c.sourceTripName, c.netAmount, formatMoney(Math.abs(c.netAmount), c.currency))}
                {!canFold && <span className="block">An organiser can fold this in.</span>}
              </>
            }
            action={
              canFold ? (
                <Button variant="secondary" size="sm" onClick={() => onFold(c)} disabled={folding} isLoading={folding}>
                  Fold in
                </Button>
              ) : undefined
            }
          />
        ))}
      </Disclosure>
    </div>
  )
}
