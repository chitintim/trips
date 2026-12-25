import { loadView } from '../../../lib/queries/loadView'
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { MetaText } from '../../../components/ui/MetaText'
import { Card, Disclosure, Row, Section, Skeleton } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useMoneyRead } from '../../../lib/queries/useHeld'
import { MoneyUnread } from '../../expenses/components/MoneyUnread'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useSections } from '../../../lib/queries/usePlanning'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useBookings } from '../../../lib/queries/useBookings'
import { useYourCostModel } from '../../../lib/queries/useYourCostModel'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { formatMoney } from '../../../lib/money/format'
import { effectiveTripStage } from '../../../lib/tripStage'
import { formatRoughEstimate } from '../../people/lib/roughCost'
import { usePayees } from '../lib/usePayees'
import { viewerReply } from '../../people/lib/viewerReply'
import { MY_SPENDING_LINK, ROUGH_ESTIMATE_LABEL, buildYourCostView, type YourCostRowView } from '../lib/yourCostView'
import { SOME_MAY_BE_IN, WAITLIST_COST, loggedFigure, payLine, plannedFigure, stillPlanned } from '../lib/costSoFar'
import { useMoneyPosition } from '../lib/useMoneyPosition'
import { fullCostLink } from '../lib/organizerLink'
import type { Trip } from '../../../types'

/**
 * "Your cost" on Today: one figure (planned until something is logged, then the logged one, never the two added up), what is still only planned, and
 * when to pay. The lines behind the figure are one tap away. Wording about the lines comes from `buildYourCostView`, the figures from `costSoFar`.
 */
export function YourCostCard({ trip }: { trip: Trip }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { model, isLoading } = useYourCostModel(trip)
  // Until the money has loaded the card cannot know what was logged or paid: it says nothing rather than something that is about to change.
  const expenses = useExpenses(trip.id)
  const settlements = useSettlements(trip.id)
  const read = useMoneyRead(trip.id)
  // a person's share of the expenses is the same with or without them; nothing about paying is said without them
  const carryovers = read.known ? read.input.carryovers : undefined
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: sections = [] } = useSections(trip.id)
  const { data: events = [] } = useTimeline(trip.id)
  const { data: bookings = [] } = useBookings(trip.id)
  const position = useMoneyPosition(trip)
  // An amount owed is followed by who it goes to (142 section 6.1 row 11).
  const payees = usePayees(trip, position?.kind === 'owe' && !position.view.square ? position.amount : null)

  const list = expenses.data?.expenses
  // The same sum as Money's "Your share of everything", from the same function and the same inputs.
  const logged = useMemo(
    () =>
      user && list
        ? explainMoneyPosition({
            expenses: list,
            settlements: settlements.data ?? [],
            carryovers,
            participantUserIds: participants.map((p) => p.user_id),
            currentUserId: user.id,
            baseCurrency: trip.base_currency,
          }).share
        : 0,
    [user, list, settlements.data, carryovers, participants, trip.base_currency]
  )

  const moneyView = loadView(expenses, settlements)
  if (isLoading || moneyView === 'loading' || (!read.known && read.pending)) {
    return (
      <Card>
        <Skeleton variant="text" lines={3} />
      </Card>
    )
  }
  if (!model || loadView(expenses) === 'failed') return null

  if (logged === 0 && viewerReply(trip, participants, user?.id) === 'waitlist') {
    return (
      <Section title="Your cost">
        <Card>
          <p className="text-body text-[var(--text-primary)]">{WAITLIST_COST}</p>
        </Card>
      </Section>
    )
  }

  const view = buildYourCostView(model)
  const exact = (v: number) => formatMoney(v, model.currency, { mode: 'exact' })
  const finished = model.mode === 'share'
  const planned = stillPlanned(model, { expenses: list ?? [], bookings, sections, events })

  // Only the organiser's rough figure is named as that, never as "your cost".
  const onlyRough = model.lines.length > 0 && model.lines.every((l) => l.kind === 'estimate')
  const rough = onlyRough ? model.lines.find((l) => !l.notShared && l.low != null) : undefined
  let figure: { title: string; meta?: string; amount?: string; onClick?: () => void } | null = null
  if (logged > 0) {
    const openSpending = () => navigate({ search: MY_SPENDING_LINK })
    figure = finished
      ? { title: exact(logged), meta: ['Your part of every expense on this trip.', view.comparison].filter(Boolean).join(' '), onClick: openSpending }
      : { title: loggedFigure(logged, model.currency), meta: 'Your part of what’s been logged.', onClick: openSpending }
  } else if (rough) {
    figure = { title: ROUGH_ESTIMATE_LABEL, meta: view.subline ?? undefined, amount: formatRoughEstimate(rough.native.low, rough.native.currency, model.currency, rough.low) }
  } else if (effectiveTripStage(trip) === 'trip_ongoing' && !view.empty) {
    // Under way with nothing written down: say that, and give the plan's figure as what it is. It is never added to a real one.
    figure = { title: 'Nothing logged yet', meta: view.headline ? [`${plannedFigure(model)} is planned.`, view.basis].filter(Boolean).join(' ') : undefined }
  } else if (view.headline) {
    figure = { title: plannedFigure(model), meta: ['From what’s planned so far.', finished ? view.subline : model.note, view.basis].filter(Boolean).join(' ') }
  } else if (view.empty) {
    figure = { title: view.empty.title, meta: view.empty.body }
  }

  const more = logged > 0 && !finished ? (planned.unsure ? SOME_MAY_BE_IN : planned.text) : null

  const owing = !!position && position.kind === 'owe' && !position.view.square
  // On the trip and once it is over, Today says what is owed once, higher up (under "Money", or with Settle up).
  const stage = effectiveTripStage(trip)
  const over = stage === 'trip_ongoing' || stage === 'trip_completed'
  // Nothing of theirs at all (not going, on no expense): no line about paying, unless money is owed.
  const pay =
    position && !over && loadView(settlements) === 'ready' && (!view.empty || logged > 0 || owing || !!position.view.held || position.hasExpenses === false)
      ? payLine({ position, frozen: trip.settlement_snapshot != null })
      : null

  const link = fullCostLink(trip)
  const notes = [view.notSharedNote, view.optionalNote, !view.empty && !finished ? view.notIncluded : null].filter(Boolean) as string[]
  const hasDetail = view.rows.length > 0 || notes.length > 0 || !!link

  const planRow = (row: YourCostRowView) => {
    const amount = row.amount.replace(/^your share /, '')
    // A long figure (two currencies, a sentence) goes on the second line so the name keeps its width.
    const long = amount.length > 16
    return (
      <Row
        key={row.id}
        title={row.label}
        meta={[long ? amount : null, row.detail, row.chip].filter(Boolean).join(' · ') || undefined}
        trailing={long ? undefined : amount}
        onClick={row.link ? () => navigate({ search: row.link as string }) : undefined}
      />
    )
  }

  return (
    <Section title={finished ? 'Your share' : 'Your cost'}>
      <Card noPadding>
        {figure && <Row data-testid="cost-figure" title={figure.title} meta={figure.meta} trailing={figure.amount} onClick={figure.onClick} />}
        {more && <p className="inset-line px-4 py-3 text-body text-[var(--text-primary)]">{more}</p>}
        {view.warnings.map((w) => (
          <p key={w} className="inset-line px-4 py-3 text-meta text-[var(--text-warn)]">
            {w}
          </p>
        ))}
        {/* on the trip and after it, "Money" higher up says this */}
        {!over && !read.known && <div className="inset-line"><MoneyUnread carriedFailed={read.carriedFailed} onRetry={read.retry} /></div>}
        {pay && <Row data-testid="cost-pay" title={pay.text} meta={pay.owes && payees.length > 0 ? (payees.length === 1 ? `To ${payees[0]}` : `To ${payees.length} people`) : undefined} onClick={() => navigate(pay.owes ? { search: '?open=settle' } : `/${trip.id}/money`)} />}
        {hasDetail && (
          <div className="inset-line">
            <Disclosure title={finished ? 'See what’s in it' : 'What’s in it'} defaultOpen={view.defaultOpen}>
              {/* Under a logged figure the lines are the plan, not the sum: they are named as that. */}
              {logged > 0 && !finished && view.rows.length > 0 && <h3 className="inset-line px-4 pt-3 text-meta font-semibold text-[var(--text-muted)]">What’s planned</h3>}
              {view.rows.map(planRow)}
              {view.moreExpenses && <Row title={view.moreExpenses.label} onClick={() => navigate({ search: view.moreExpenses!.link })} />}
              {(notes.length > 0 || link) && (
                <div className="inset-line space-y-2 px-4 py-3">
                  {notes.map((n) => (
                    <p key={n} className="text-meta text-[var(--text-muted)]">
                      <MetaText text={n} />
                    </p>
                  ))}
                  {link && (
                    <a href={link.href} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center break-all text-body font-semibold text-[var(--text-action)]">
                      Organiser’s link: {link.host}
                    </a>
                  )}
                </div>
              )}
            </Disclosure>
          </div>
        )}
      </Card>
    </Section>
  )
}
