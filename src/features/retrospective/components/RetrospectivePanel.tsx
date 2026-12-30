import { DATES_UNDECIDED, datesUndecided } from '../../../lib/tripDates'
import { loadView } from '../../../lib/queries/loadView'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useEffect, useMemo, useState } from 'react'
import { Button, Card, EmptyState, Icon, Money, Row, Section, Skeleton, UserAvatar, useToast } from '../../../components/ui'
import { formatDay } from '../../../lib/time/format'
import { useTrip, useParticipants } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { getReceiptUrl } from '../../../lib/receiptUpload'
import { ReceiptLightbox } from '../../expenses/components/ReceiptLightbox'
// Imported directly from its component file, not the `places` barrel: the
// barrel deliberately omits PlaceMapThumb from its eager exports (it pulls
// in leaflet, ~2.7MB) since the barrel itself is imported eagerly elsewhere.
// RetrospectivePanel is already lazy-loaded as a whole chunk, so importing
// it here directly keeps leaflet out of the main bundle (WSH perf pass).
import { PlaceMapThumb } from '../../places/components/PlaceMapThumb'
import { streamChatMessage, ChatQuotaError, CHAT_QUOTA_MESSAGE } from '../../chat'
import { computeTripStats, categoryMeta, buildSummaryText } from '../lib/tripStats'

export interface RetrospectivePanelProps {
  tripId: string
}

const RECAP_PROMPT =
  'Write a warm, fun 5-line recap of this trip for the group to look back on. ' +
  'Use the plan and expenses tools to ground it in what actually happened (places, highlights, spending vibe). ' +
  'No headings, no bullet points — just a short paragraph. Do not propose any changes.'

/**
 * Trip retrospective (plan §15): the payoff screen for trip_completed
 * trips — trip in numbers, places-visited mini map, receipts gallery,
 * superlatives, optional AI recap, and a copyable text summary. Everything
 * is computed client-side from data v2 already collects.
 */
export function RetrospectivePanel({ tripId }: RetrospectivePanelProps) {
  const { showToast } = useToast()
  const { data: trip, isLoading: tripLoading, refetch: refetchTrip } = useTrip(tripId)
  const expensesQuery = useExpenses(tripId)
  const { data: expensesData, isLoading: expensesLoading, refetch: refetchExpenses } = expensesQuery
  const { data: participants } = useParticipants(tripId)
  const { data: places } = usePlaces(tripId)

  const baseCurrency = trip?.base_currency || 'GBP'
  const stats = useMemo(
    () => computeTripStats(expensesData?.expenses ?? [], baseCurrency),
    [expensesData, baseCurrency]
  )

  const namesById = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of participants ?? []) {
      map.set(p.user_id, (p.user?.full_name || 'Someone').split(' ')[0])
    }
    return map
  }, [participants])
  const avatarsById = useMemo(() => {
    const map = new Map<string, unknown>()
    for (const p of participants ?? []) map.set(p.user_id, p.user ?? null)
    return map
  }, [participants])

  // ---- Receipts gallery (signed URLs, private bucket) --------------------
  const receiptPaths = useMemo(
    () => (expensesData?.expenses ?? []).filter((e) => e.receipt_url).map((e) => ({ id: e.id, path: e.receipt_url as string, label: e.description })),
    [expensesData]
  )
  const [receiptUrls, setReceiptUrls] = useState<Array<{ id: string; path: string; url: string; label: string }>>([])
  const [openReceipt, setOpenReceipt] = useState<{ path: string; label: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all(
      receiptPaths.slice(0, 12).map(async ({ id, path, label }) => {
        try {
          return { id, path, url: await getReceiptUrl(path), label }
        } catch {
          return null
        }
      })
    ).then((urls) => {
      if (!cancelled) setReceiptUrls(urls.filter((u): u is { id: string; path: string; url: string; label: string } => !!u))
    })
    return () => {
      cancelled = true
    }
  }, [receiptPaths])

  // ---- AI recap (graceful skip on quota/unavailability) ------------------
  const recapCacheKey = `retro-recap:${tripId}`
  const [recap, setRecap] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(recapCacheKey)
    } catch {
      return null
    }
  })
  const [recapLoading, setRecapLoading] = useState(false)
  const [recapNote, setRecapNote] = useState<string | null>(null)

  const generateRecap = async () => {
    setRecapLoading(true)
    setRecapNote(null)
    let text = ''
    try {
      await streamChatMessage(tripId, RECAP_PROMPT, {
        onText: (delta) => {
          text += delta
          setRecap(text)
        },
        onProposal: () => undefined,
        onDone: (message) => {
          const final = message || text
          setRecap(final)
          try {
            window.sessionStorage.setItem(recapCacheKey, final)
          } catch {
            /* cache is best-effort */
          }
        },
        onError: () => setRecapNote("The recap isn't available right now — the numbers below still tell the story."),
      })
    } catch (err) {
      setRecap(null)
      setRecapNote(
        err instanceof ChatQuotaError
          ? CHAT_QUOTA_MESSAGE
          : "The recap isn't available right now — the numbers below still tell the story."
      )
    } finally {
      setRecapLoading(false)
    }
  }

  const handleCopySummary = async () => {
    if (!trip) return
    try {
      await navigator.clipboard.writeText(buildSummaryText(trip.name, stats, namesById) + (recap ? `\n\n${recap}` : ''))
      showToast({ type: 'success', message: 'Summary copied', description: 'Paste it into the group chat.' })
    } catch {
      showToast({ type: 'error', message: "Couldn't copy to clipboard" })
    }
  }

  if (tripLoading || expensesLoading) {
    return <Skeleton variant="list" lines={6} />
  }
  if (!trip) {
    return (
      <EmptyState
        title="Couldn't load this trip's recap."
        action={
          <Button variant="secondary" onClick={() => refetchTrip()}>
            Try again
          </Button>
        }
      />
    )
  }

  const pinnedPlaces = (places ?? []).filter((p) => p.lat != null && p.lng != null)
  const going = (participants ?? []).length || stats.byPerson.length
  const perHead = going > 0 ? Math.round(stats.totalMinor / going) : 0
  const maxDay = Math.max(1, ...stats.byDay.map((d) => d.amountMinor))
  const maxCategory = Math.max(1, ...stats.byCategory.map((c) => c.amountMinor))
  const s = stats.superlatives
  const money = (minor: number) => <Money minor={minor} currency={baseCurrency} />
  const nameOf = (userId: string) => namesById.get(userId) ?? 'Someone'
  const when = datesUndecided(trip)
    ? DATES_UNDECIDED
    : [trip.start_date, trip.end_date]
        .filter(Boolean)
        .map((d) => formatDay(d, { year: true }))
        .join(' to ')

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="break-words text-heading text-[var(--text-primary)]">{trip.name}</h2>
        <p className="break-words text-meta text-[var(--text-muted)]">{[when, trip.location].filter(Boolean).join(' · ')}</p>
      </div>

      {/* ---- AI recap ---------------------------------------------------- */}
      {(recap || !tripWriteState(trip).readOnly) && (
        <Card>
          {recap ? (
            <p className="whitespace-pre-wrap break-words text-body text-[var(--text-primary)]">{recap}</p>
          ) : (
            <div className="space-y-3">
              <p className="text-body text-[var(--text-secondary)]">Want a five-line story of the trip, written from the plan and receipts?</p>
              <Button onClick={generateRecap} isLoading={recapLoading}>
                Write the recap
              </Button>
            </div>
          )}
          {recapNote && <p className="mt-2 text-meta text-[var(--text-muted)]">{recapNote}</p>}
        </Card>
      )}

      {/* ---- Trip in numbers --------------------------------------------- */}
      {loadView(expensesQuery) === 'failed' ? (
        <EmptyState
          title="Couldn't load the expenses."
          action={
            <Button variant="secondary" onClick={() => void refetchExpenses()}>
              Try again
            </Button>
          }
        />
      ) : stats.expenseCount === 0 ? (
        <EmptyState title="No expenses recorded." description="Numbers show up here once the trip has some spending history." compact />
      ) : (
        <>
          <Section title="In numbers">
            <Card noPadding>
              <Row title="Total spent" trailing={money(stats.totalMinor)} />
              <Row title="Average per person going" trailing={money(perHead)} />
              <Row title="Expenses" trailing={String(stats.expenseCount)} />
              <Row title="Days with spending" trailing={String(stats.byDay.length)} />
            </Card>
            {stats.skippedCount > 0 && (
              <p className="mt-2 text-meta text-[var(--text-muted)]">
                {stats.skippedCount} expense{stats.skippedCount === 1 ? ' has' : 's have'} no exchange rate yet and {stats.skippedCount === 1 ? 'is' : 'are'} left out of these totals.
              </p>
            )}
          </Section>

          {(s.mostExpensiveMeal || s.cheapestDay || s.biggestPayer) && (
            <Section title="Highlights">
              <Card noPadding>
                {s.mostExpensiveMeal && <Row leading={<Icon name="food" />} title="Most expensive meal" meta={s.mostExpensiveMeal.description} trailing={money(s.mostExpensiveMeal.amountMinor)} />}
                {s.cheapestDay && <Row leading={<Icon name="coins" />} title="Cheapest day" meta={formatDay(s.cheapestDay.date)} trailing={money(s.cheapestDay.amountMinor)} />}
                {s.biggestPayer && <Row leading={<Icon name="trophy" />} title="Biggest payer" meta={nameOf(s.biggestPayer.userId)} trailing={money(s.biggestPayer.amountMinor)} />}
              </Card>
            </Section>
          )}

          <Section title="By category">
            <Card noPadding>
              {stats.byCategory.map((c) => {
                const meta = categoryMeta(c.category)
                return <Row key={c.category} leading={<Icon name={meta.icon} />} title={<span className="flex flex-wrap justify-between gap-x-3"><span className="min-w-0 break-words">{meta.label}</span><span className="tabular-nums">{money(c.amountMinor)}</span></span>} meta={<Bar value={c.amountMinor} max={maxCategory} />} />
              })}
            </Card>
          </Section>

          <Section title="Who paid">
            <Card noPadding>
              {stats.byPerson.map((p) => (
                <Row key={p.userId} leading={<UserAvatar avatarData={avatarsById.get(p.userId)} size="sm" alt="" />} title={nameOf(p.userId)} trailing={money(p.amountMinor)} />
              ))}
            </Card>
          </Section>

          {stats.byDay.length > 1 && (
            <Section title="Spend per day">
              <Card noPadding>
                {stats.byDay.map((d) => (
                  <Row key={d.date} title={formatDay(d.date)} meta={<Bar value={d.amountMinor} max={maxDay} />} trailing={money(d.amountMinor)} />
                ))}
              </Card>
            </Section>
          )}
        </>
      )}

      {/* ---- Places visited ---------------------------------------------- */}
      {pinnedPlaces.length > 0 && (
        <Section title="Everywhere you went">
          <Card>
            <div className="flex gap-3 overflow-x-auto">
              {pinnedPlaces.map((place) => (
                <div key={place.id} className="w-40 shrink-0">
                  <PlaceMapThumb lat={place.lat as number} lng={place.lng as number} height={96} />
                  <p className="mt-1 flex items-start gap-1 text-meta text-[var(--text-secondary)]">
                    <Icon name="pin" size={20} />
                    <span className="min-w-0 break-words">{place.name}</span>
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </Section>
      )}

      {/* ---- Receipts gallery --------------------------------------------- */}
      {receiptUrls.length > 0 && (
        <Section title="Receipts">
          <Card>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {receiptUrls.map((r) => (
                <button key={r.id} type="button" onClick={() => setOpenReceipt(r)} title={r.label} className="block overflow-hidden rounded-control border border-[var(--border-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]">
                  <img src={r.url} alt={`Receipt: ${r.label}`} className="h-24 w-full object-cover" loading="lazy" />
                </button>
              ))}
            </div>
          </Card>
        </Section>
      )}

      {openReceipt && <ReceiptLightbox path={openReceipt.path} title={openReceipt.label} onClose={() => setOpenReceipt(null)} />}

      <div className="flex justify-center">
        <Button variant="quiet" size="sm" onClick={handleCopySummary}>
          Copy summary text
        </Button>
      </div>
    </div>
  )
}

/** A value beside its bar (the amount is on the row). Spans: a row's second line cannot hold a div. */
function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span aria-hidden="true" className="mt-1 block h-2 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
      <span className="block h-full rounded-full bg-[var(--action)]" style={{ width: `${Math.max(2, Math.round((value / max) * 100))}%` }} />
    </span>
  )
}
