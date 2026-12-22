import { useNavigate } from 'react-router-dom'
import { Card, Disclosure, Row, Section, Skeleton } from '../../../components/ui'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useYourCostModel } from '../../../lib/queries/useYourCostModel'
import { formatMoney } from '../../../lib/money/format'
import { formatRoughEstimate } from '../../people/lib/roughCost'
import { ROUGH_ESTIMATE_LABEL, buildYourCostView } from '../lib/yourCostView'
import { safeExternalUrl, externalHostLabel } from '../lib/organizerLink'
import type { Trip } from '../../../types'

/**
 * "Your cost" on Today, in two lines: what is planned for you, and your share of expenses so far (once finished: your share). What is in the figure,
 * and the notes about it, are one tap away. All wording about the lines comes from `buildYourCostView`.
 */
export function YourCostCard({ trip }: { trip: Trip }) {
  const navigate = useNavigate()
  const { model, isLoading } = useYourCostModel(trip)
  // Until the expenses have loaded the card cannot know whether any were logged: never say "no expenses were logged" while loading.
  const expenses = useExpenses(trip.id)

  if (isLoading || expenses.isLoading || (!expenses.isSuccess && !expenses.isError)) {
    return (
      <Card>
        <Skeleton variant="text" lines={3} />
      </Card>
    )
  }
  if (!model || expenses.isError) return null
  const view = buildYourCostView(model)
  const exact = (v: number) => formatMoney(v, model.currency, { mode: 'exact' })
  const share = view.mode === 'share' && model.share != null ? model.share : null
  const spent = share == null && model.alreadySpent != null && model.alreadySpent > 0 ? model.alreadySpent : null

  // The planned line. Only the organiser's rough figure is named as that, never as "your cost".
  const onlyRough = model.lines.length > 0 && model.lines.every((l) => l.kind === 'estimate')
  const rough = onlyRough ? model.lines.find((l) => !l.notShared && l.low != null) : undefined
  let planned: { title: string; meta?: string; amount?: string } | null = null
  if (share != null) {
    planned = { title: 'Your part of every expense', meta: view.comparison ?? undefined, amount: exact(share) }
  } else if (rough) {
    planned = { title: ROUGH_ESTIMATE_LABEL, meta: view.subline ?? undefined, amount: formatRoughEstimate(rough.native.low, rough.native.currency, model.currency, rough.low) }
  } else if (view.headline) {
    planned = { title: 'Planned for you', meta: [view.subline, view.basis].filter(Boolean).join(' ') || undefined, amount: model.totals.text }
  } else if (view.empty && spent == null) {
    planned = { title: view.empty.title, meta: view.empty.body }
  }

  // The link belongs to the reply-tracking settings: kept on the trip when tracking is off, but not shown.
  const fullCostLink = trip.confirmation_enabled === true ? trip.full_cost_link : null
  const href = safeExternalUrl(fullCostLink)
  const host = href ? externalHostLabel(fullCostLink) : null
  const notes = [view.notSharedNote, view.optionalNote, !view.empty && view.mode === 'estimate' ? view.notIncluded : null].filter(Boolean) as string[]
  const hasDetail = view.rows.length > 0 || notes.length > 0 || !!host

  return (
    <Section title={share != null ? 'Your share' : 'Your cost'}>
      <Card noPadding>
        {planned && <Row title={planned.title} meta={planned.meta} trailing={planned.amount} />}
        {spent != null && <Row title="Your share of expenses so far" meta="Everything logged in Money" trailing={exact(spent)} onClick={() => navigate({ search: '?tab=my-spending' })} />}
        {view.warnings.map((w) => (
          <p key={w} className="border-t border-[var(--border-subtle)] px-4 py-3 text-meta text-[var(--text-warn)]">
            {w}
          </p>
        ))}
        {hasDetail && (
          <div className="border-t border-[var(--border-subtle)]">
            <Disclosure title={share != null ? 'See what’s in it' : 'What’s in it'}>
              {view.rows.map((row) => {
                const amount = row.amount.replace(/^your share /, '')
                // A long figure (two currencies, a sentence) goes on the second line so the name keeps its width.
                const long = amount.length > 16
                return (
                  <Row
                    key={row.id}
                    className="border-t"
                    title={row.label}
                    meta={[long ? amount : null, row.detail, row.chip].filter(Boolean).join(' · ') || undefined}
                    trailing={long ? undefined : amount}
                    onClick={row.link ? () => navigate({ search: row.link as string }) : undefined}
                  />
                )
              })}
              {view.moreExpenses && (
                <Row className="border-t" title={view.moreExpenses.label} onClick={() => navigate({ search: view.moreExpenses!.link })} />
              )}
              {(notes.length > 0 || host) && (
                <div className="space-y-1 border-t border-[var(--border-subtle)] px-4 py-3">
                  {notes.map((n) => (
                    <p key={n} className="text-meta text-[var(--text-muted)]">
                      {n}
                    </p>
                  ))}
                  {host && (
                    <a href={href as string} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center break-all text-body font-semibold text-[var(--text-action)]">
                      Organiser’s link: {host}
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
