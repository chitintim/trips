// Daily FX Rate Refresh Edge Function v2 (plan §11 -- simplified)
//
// An expense entered today gets today's latest available rate immediately (client-side). This nightly
// job is CONSERVATIVE (rule in candidates.ts): it fills a MISSING rate, and finishes a rate that was left provisional (its own 'latest', or a
// recent dated rate that predates the payment date's business day). It never overwrites a rate an expense has carried since entry, nor a
// manual one. POST {"dry_run": true} reports what it would change and writes nothing. It resolves the correct
// locked rate for each such expense's payment date and updates the expense
// + its splits through the service-role RPC apply_fx_rate (which re-checks the trip is not frozen at write time). Rate lock convention (plan §11): expense (payment) date;
// weekends/holidays resolve to the most recent prior business day
// (frankfurter does this server-side by returning the nearest prior
// published date).
//
// Sources: frankfurter.app (ECB, keyless, historical to 1999) -> fallback
// open.er-api.com (for non-ECB currencies; latest-only). All fetched rates
// are cached in fx_rates so each pair/date hits the API once ever.
//
// Cron contract: same function name, same weekday schedule (16:30 UTC, after ECB ~16:00 CET publish). The job authenticates with the x-cron-secret
// header (_shared/cronAuth.ts); supabase/rehearsal/20261222150000_reminders_cron_cutover.sql puts it on the job.
//
// Service-role use is sanctioned here (plan §16): fx_rates is one of the
// three tables the service role may write (fx_rates, ai_usage, rate_limits);
// expense fx fields are system-maintained financial plumbing -- matches v1.

import { todayInZone } from '../_shared/time/zones.ts'
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { addDays, candidateOrFilter, type FxCandidateRow } from './candidates.ts'
import { refreshExpenseRates, type RateResult } from './refresh.ts'
import { withHeartbeat } from '../_shared/heartbeat.ts'
import { isCronCaller } from '../_shared/cronAuth.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Currencies pre-cached daily even if no expense needs them (the frequent
// set; the per-expense refresh below fetches anything else on demand, so
// this list is a warm-cache optimization, not a support boundary --
// plan §11 opens the currency list to any ISO 4217).
const PRECACHE_CURRENCIES = ['EUR', 'USD', 'CHF', 'JPY', 'AUD', 'CAD', 'SGD', 'HKD', 'NOK', 'SEK', 'DKK', 'THB', 'NZD']
const FETCH_TIMEOUT_MS = 8000

async function fetchWithTimeout(url: string): Promise<Response | null> {
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const response = await fetch(url, { signal: controller.signal })
    clearTimeout(timeout)
    return response.ok ? response : null
  } catch {
    return null
  }
}

/**
 * Fetch the rate from `fromCurrency` to `toCurrency` for `date` (YYYY-MM-DD).
 * frankfurter resolves weekends/holidays to the most recent prior business
 * day and reports the resolved date. Falls back to open.er-api.com, which
 * only has TODAY's rate: that is returned as source 'latest' (dated today, never as the payment date).
 */
async function fetchRate(date: string, fromCurrency: string, toCurrency: string, today: string): Promise<RateResult | null> {
  const from = encodeURIComponent(fromCurrency)
  const to = encodeURIComponent(toCurrency)
  const frankfurterResponse = await fetchWithTimeout(`https://api.frankfurter.app/${encodeURIComponent(date)}?from=${from}&to=${to}`)
  if (frankfurterResponse) {
    try {
      const data = await frankfurterResponse.json()
      const rate = data?.rates?.[toCurrency]
      if (typeof rate === 'number' && rate > 0) return { date: data.date ?? date, rate, source: 'frankfurter' }
    } catch { /* fall through */ }
  }
  const erApiResponse = await fetchWithTimeout(`https://open.er-api.com/v6/latest/${from}`)
  if (erApiResponse) {
    try {
      const data = await erApiResponse.json()
      const rate = data?.rates?.[toCurrency]
      if (typeof rate === 'number' && rate > 0) return { date: today, rate, source: 'latest' }
    } catch { /* fall through */ }
  }
  return null
}

Deno.serve(withHeartbeat('refresh-fx-rates', async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Cron or operator only (_shared/cronAuth.ts, the same rule as auto-chase): the service-role key, or the x-cron-secret header matching
    // app_secrets.refresh_fx_rates_cron_secret. A signed-in user's JWT, or the public anon key, is not enough: this re-rates expenses across all trips.
    if (!(await isCronCaller(req, { db: supabaseAdmin, serviceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? null, secretName: 'refresh_fx_rates_cron_secret' }))) {
      return new Response(
        JSON.stringify({ success: false, error: 'refresh-fx-rates is cron/service-role only' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Dry run: {"dry_run": true} in the body (or ?dry_run=1). Looks up and labels every rate as a real run would and reports what it WOULD change,
    // but writes nothing: no rate applied to an expense and no row added to fx_rates. Use it for the first run after release.
    const body = await req.json().catch(() => null) as { dry_run?: unknown } | null
    const dryRun = body?.dry_run === true || new URL(req.url).searchParams.get('dry_run') === '1'

    const now = new Date()
    const todayStr = todayInZone(now, 'UTC') // the rate source publishes by UTC / ECB day, not by any person's

    console.log(`[refresh-fx-rates] Running for date: ${todayStr}${dryRun ? ' (DRY RUN: nothing will be written)' : ''}`)

    // ---- 1. Pre-cache today's rates for the common currency set (X -> GBP) ----
    // Kept from v1 so the client's 3-tier cache (memory -> fx_rates -> API)
    // finds today's entries in the DB.
    let ratesCached = 0
    {
      const targets = PRECACHE_CURRENCIES.join(',')
      const response = await fetchWithTimeout(`https://api.frankfurter.app/${todayStr}?from=GBP&to=${encodeURIComponent(targets)}`)
      if (response && !dryRun) {
        try {
          const data = await response.json()
          const actualDate = data.date ?? todayStr
          const upserts = Object.entries(data.rates ?? {}).map(([currency, gbpToX]) => ({
            rate_date: actualDate,
            from_currency: currency,
            to_currency: 'GBP',
            rate: 1 / (gbpToX as number), // API gives GBP->X; we store X->GBP
            source: 'frankfurter',
            fetched_at: new Date().toISOString(),
          }))
          if (upserts.length > 0) {
            const { error } = await supabaseAdmin
              .from('fx_rates')
              .upsert(upserts, { onConflict: 'rate_date,from_currency,to_currency' })
            if (error) console.error('[refresh-fx-rates] precache upsert error:', error)
            else ratesCached = upserts.length
          }
        } catch (e) {
          console.error('[refresh-fx-rates] precache parse error:', e)
        }
      }
    }

    // ---- 2. Re-rate expenses (MON-4, BUG-MONEY-09) ----
    // Candidates: no rate yet, or a rate not yet 'resolved' (see candidates.ts), on open (not frozen) trips, up to today.
    // Keyset-paged by id, 500 at a time, so no 1000-row ceiling and weekend rows stop coming back once resolved.
    const outcome = await refreshExpenseRates({
      today: todayStr,
      dryRun,
      listCandidates: async (afterId, limit) => {
        let q = supabaseAdmin
          .from('expenses')
          .select('id, trip_id, amount, currency, fx_rate, payment_date, fx_rate_date, rate_source, trips!inner(base_currency, settlement_snapshot)')
          .or(candidateOrFilter(todayStr))
          .is('trips.settlement_snapshot', null)
          .lte('payment_date', todayStr) // future-dated expenses wait until their date arrives
          .order('id', { ascending: true })
          .limit(limit)
        if (afterId) q = q.gt('id', afterId)
        const { data, error } = await q
        if (error) throw error
        return (data ?? []) as unknown as FxCandidateRow[]
      },
      cachedRate: async (from, to, date) => {
        // Only dated ECB rates count: a cached open.er-api row may be a latest rate stamped with a date.
        const { data: cached } = await supabaseAdmin
          .from('fx_rates')
          .select('rate, rate_date, source')
          .eq('from_currency', from)
          .eq('to_currency', to)
          .in('source', ['frankfurter', 'historical'])
          .lte('rate_date', date)
          .gte('rate_date', addDays(date, -5))
          .order('rate_date', { ascending: false })
          .limit(1)
          .maybeSingle()
        return cached ? { date: cached.rate_date as string, rate: Number(cached.rate), source: 'frankfurter' } : null
      },
      fetchRate: (date, from, to) => fetchRate(date, from, to, todayStr),
      storeRate: async (from, to, r) => {
        await supabaseAdmin.from('fx_rates').upsert(
          [{ rate_date: r.date, from_currency: from, to_currency: to, rate: r.rate, source: r.source, fetched_at: new Date().toISOString() }],
          { onConflict: 'rate_date,from_currency,to_currency' }
        )
      },
      applyRate: async (expenseId, rate, rateDate, source) => {
        const { data, error } = await supabaseAdmin.rpc('apply_fx_rate', { p_expense_id: expenseId, p_rate: rate, p_rate_date: rateDate, p_source: source })
        if (error) throw error
        const r = (data ?? {}) as { updated?: boolean; reason?: string | null }
        return { updated: r.updated === true, reason: (r.reason ?? null) as 'frozen' | 'not_found' | 'base_currency' | 'manual' | 'final' | null }
      },
    })
    console.log(`[refresh-fx-rates] ${outcome.candidatesScanned} candidates over ${outcome.pages} page(s): ${outcome.expensesUpdated} updated, ${outcome.skippedFrozen} frozen, ${outcome.skippedFinal} left alone, ${outcome.failed} failed${dryRun ? `, ${outcome.wouldUpdate} WOULD be updated (dry run)` : ''}`)
    for (const line of outcome.sample) console.log(`[refresh-fx-rates] would change: ${line}`)
    const expensesUpdated = outcome.expensesUpdated

    const result = {
      success: outcome.failed === 0 || outcome.expensesUpdated > 0,
      dryRun,
      wouldUpdate: outcome.wouldUpdate,
      sample: outcome.sample,
      skippedFinal: outcome.skippedFinal,
      date: todayStr,
      ratesCached,
      expensesUpdated,
      candidatesScanned: outcome.candidatesScanned,
      skippedFrozen: outcome.skippedFrozen,
      failed: outcome.failed,
    }

    console.log('[refresh-fx-rates] Done:', result)

    // Every row failing (for example the apply_fx_rate function is not on the database yet) must not look like a good night.
    const allFailed = !dryRun && outcome.failed > 0 && outcome.expensesUpdated === 0
    return new Response(JSON.stringify(result), {
      status: allFailed ? 500 : 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('[refresh-fx-rates] Error:', error)
    return new Response(
      JSON.stringify({ success: false, error: (error as Error).message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
}))
