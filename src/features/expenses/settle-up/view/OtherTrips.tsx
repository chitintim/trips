/** Debts from other trips: the ones already folded into this trip, and the ones an organiser could fold in. */
import { Badge, Button, Card, Disclosure, Row, Section } from '../../../../components/ui'
import { MetaText } from '../../../../components/ui/MetaText'
import type { SettlementCarryover } from '../../../../lib/queries/useSettlements'
import type { partitionCarryovers } from '../../lib/balances'
import { formatMoney } from '../../lib/formatMoney'
import { carryoverCandidateLine, carryoverRefusedLine, carryoverSentence } from '../freezeRefusals'
import { otherTripsLine } from '../messages'
import type { useCarryoverCandidates } from '../useCarryoverCandidates'

// `refused`: why the database would not take it (carryOffers' carryRefusal). Optional, so that an offer without one is read as allowed.
type Candidate = NonNullable<ReturnType<typeof useCarryoverCandidates>['data']>[number] & { refused?: 'not_organiser' | 'source_archived' | 'account_deleted' | 'source_frozen' | 'source_list' | null }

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
  // a line that has gone to another trip is not "from" one: it gets its own heading
  const here = carryovers.filter((c) => !c.movedTo)
  const moved = carryovers.filter((c) => c.movedTo)
  const excludedIds = new Set([...excluded.excludedCurrency, ...excluded.excludedParticipant].map((c) => c.id))
  const count = excluded.excludedCurrency.length + excluded.excludedParticipant.length
  return (
    <>
      {here.length > 0 && (
        <Section title="From other trips">
          <Card noPadding>
            {here.map((c) => (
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
              ? `${count} of these ${count === 1 ? "isn't" : "aren't"} in the amounts above (${[
                  excluded.excludedCurrency.length > 0 ? 'different currency' : '',
                  excluded.excludedParticipant.length > 0 ? 'somebody has left the trip' : '',
                ]
                  .filter(Boolean)
                  .join('; ')}).`
              : 'These are already in the amounts above.'}
          </p>
        </Section>
      )}
      {moved.length > 0 && (
        <Section title="Moved to another trip">
          <Card noPadding>
            {moved.map((c) => (
              // named as the debt it was, not as the turned-round line the sums use
              <Row key={c.id} title={carryoverSentence(viewerId, c.to_user_id, c.from_user_id, nameOf)} meta="This is on another trip now. Pay it there, not here." trailing={formatMoney(c.amount, c.currency)} />
            ))}
          </Card>
          <p className="pt-2 text-meta text-[var(--text-muted)]">These are already taken off the amounts above.</p>
        </Section>
      )}
    </>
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
  const trips = new Set(candidates.map((c) => c.sourceTripId)).size
  // One line never carries two totals (142 6.2): money both ways is said row by row, and the closed line counts the trips.
  const oneWay = new Set(candidates.map((c) => c.netAmount > 0)).size === 1
  const counted = `${trips} ${trips === 1 ? 'trip' : 'trips'}`
  // Why something cannot be added is said once for a trip, on the first row it applies to. Whether it can is the offer's own word (carryRefusal).
  const said = new Set<string>()
  const why = (c: Candidate): string | null => {
    if (!c.refused || c.refused === 'not_organiser') return null
    const line = carryoverRefusedLine(c.refused, c.sourceTripName, c.otherUserName)
    if (said.has(`${c.sourceTripId}:${line}`)) return null
    said.add(`${c.sourceTripId}:${line}`)
    return line
  }
  return (
    <div className="inset-line">
      <Disclosure title="Not settled on other trips" meta={oneWay ? <MetaText parts={[otherTripsLine(candidates), counted]} /> : counted}>
        <p className="px-4 pb-2 text-meta text-[var(--text-muted)]">Money still owed on earlier trips. You can settle it here with the rest, if an organiser adds it.</p>
        {candidates.map((c) => {
          const reason = why(c)
          return (
          <Row
            key={`${c.sourceTripId}:${c.otherUserId}:${c.currency}`}
            title={c.sourceTripName}
            meta={
              <>
                {carryoverCandidateLine(c.sourceTripName, c.netAmount, formatMoney(Math.abs(c.netAmount), c.currency), c.otherUserName)}
                {reason && <span className="block">{reason}</span>}
                {!canFold && (!c.refused || c.refused === 'not_organiser') && <span className="block">An organiser can add this to this trip.</span>}
              </>
            }
            action={
              canFold && !c.refused ? (
                <Button variant="secondary" size="sm" onClick={() => onFold(c)} disabled={folding} isLoading={folding}>
                  Add to this trip
                </Button>
              ) : undefined
            }
          />
          )
        })}
      </Disclosure>
    </div>
  )
}
