import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { Expense, ExpenseSplit, ExpenseInsert, ExpenseUpdate, User } from '../../types'
import { Tables, TablesInsert } from '../../types/database.types'
import { queryKeys } from './queryKeys'
import { assertRowsAffected } from './assertRowsAffected'
import { toMinorUnits } from '../money'
import { refreshAfterRefusal } from '../writeRefusals'
import { resolveExpenseFxFields, FxLookupError } from '../fx/resolveExpenseFxFields'
import { buildSplitRows, buildExpensePayload } from '../../features/expenses/editor/expenseSavePayload'
import { parseDecimalInput } from '../money/parseMoneyInput'
import { newExpenseClientId } from '../../features/expenses/editor/clientId'

export { newExpenseClientId }
import type { ExpenseWizardDraft } from '../../features/expenses/editor/wizardState'

export type ExpenseLineItem = Tables<'expense_line_items'>
export type ExpenseItemClaim = Tables<'expense_item_claims'>
export type ExpenseAllocationLink = Tables<'expense_allocation_links'>

export interface ExpenseWithDetails extends Expense {
  payer: User
  splits: Array<ExpenseSplit & { user: User }>
  line_items: ExpenseLineItem[]
  claims: Array<ExpenseItemClaim & { user: Pick<User, 'id' | 'full_name' | 'avatar_url' | 'avatar_data'> }>
  allocation_link: ExpenseAllocationLink | null
  expected_participants: string[]
}

/** Rows the database returns per request (PostgREST's default cap); a bigger list is read page by page. */
export const READ_PAGE_SIZE = 1000
/** More pages than this means something is wrong (a runaway query), not a big trip. */
export const READ_MAX_PAGES = 20

type PageResult<T> = { data: T[] | null; error: { message: string } | null }

/**
 * Reads EVERY row of a query, one `.range` page at a time. A plain select silently stops at 1,000 rows, which would drop expenses, lines or claims
 * from the balances without any error. `fetchPage(from, to)` must run the same ordered query for that inclusive range (order by a unique column so pages
 * never overlap). Throws when the last page is still full after READ_MAX_PAGES pages: a partial list is never returned as if it were whole.
 */
export async function fetchAll<T>(fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>, pageSize = READ_PAGE_SIZE): Promise<T[]> {
  const rows: T[] = []
  for (let page = 0; page < READ_MAX_PAGES; page++) {
    const { data, error } = await fetchPage(page * pageSize, page * pageSize + pageSize - 1)
    if (error) throw error
    const got = data ?? []
    rows.push(...got)
    if (got.length < pageSize) return rows
  }
  throw new Error('This trip has more records than can be loaded at once. Please contact support.')
}

/**
 * Full expenses list for a trip, assembled exactly like ExpensesTab's
 * fetchExpenses: base select with nested payer/splits, then three batched
 * follow-up queries (line items, claims, allocation links) keyed by the
 * itemized expense ids, plus a selections lookup for option-linked expenses
 * and the trip's settlements (so balances can be computed without a second
 * round-trip).
 */
export function useExpenses(tripId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.expenses(tripId || ''),
    queryFn: async (): Promise<{ expenses: ExpenseWithDetails[]; settlements: Tables<'settlements'>[] }> => {
      const expensesData = await fetchAll((from, to) =>
        supabase
          .from('expenses')
          .select(
            `
          *,
          payer:paid_by (*),
          splits:expense_splits (
            *,
            user:user_id (*)
          )
        `
          )
          .eq('trip_id', tripId as string)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to)
      )

      const rawExpenses = (expensesData || []) as unknown as ExpenseWithDetails[]

      const itemizedExpenseIds = rawExpenses.filter((e) => e.ai_parsed && e.status).map((e) => e.id)

      const optionIds = [...new Set(rawExpenses.filter((e) => e.option_id).map((e) => e.option_id as string))]

      type ClaimRow = ExpenseItemClaim & { user: Pick<User, 'id' | 'full_name' | 'avatar_url' | 'avatar_data'> }
      const [lineItemsData, claimsData, linksData, selectionsData, settlementsData] = await Promise.all([
        itemizedExpenseIds.length > 0
          ? fetchAll<ExpenseLineItem>((from, to) =>
              supabase.from('expense_line_items').select('*').in('expense_id', itemizedExpenseIds).order('expense_id').order('line_number').order('id').range(from, to)
            )
          : Promise.resolve([] as ExpenseLineItem[]),
        itemizedExpenseIds.length > 0
          ? fetchAll<ClaimRow>(
              (from, to) =>
                supabase
                  .from('expense_item_claims')
                  .select('*, user:users!expense_item_claims_user_id_fkey (id, full_name, avatar_url, avatar_data)')
                  .in('expense_id', itemizedExpenseIds)
                  .order('id')
                  .range(from, to) as unknown as PromiseLike<PageResult<ClaimRow>>
            )
          : Promise.resolve([] as ClaimRow[]),
        itemizedExpenseIds.length > 0
          ? fetchAll<ExpenseAllocationLink>((from, to) => supabase.from('expense_allocation_links').select('*').in('expense_id', itemizedExpenseIds).order('id').range(from, to))
          : Promise.resolve([] as ExpenseAllocationLink[]),
        optionIds.length > 0
          ? fetchAll<{ option_id: string; user_id: string }>((from, to) =>
              supabase.from('selections').select('option_id, user_id').in('option_id', optionIds).order('option_id').order('user_id').range(from, to)
            )
          : Promise.resolve([] as { option_id: string; user_id: string }[]),
        fetchAll<Tables<'settlements'>>((from, to) => supabase.from('settlements').select('*').eq('trip_id', tripId as string).order('created_at').order('id').range(from, to)),
      ])

      const lineItemsByExpense = new Map<string, ExpenseLineItem[]>()
      for (const item of lineItemsData) {
        const list = lineItemsByExpense.get(item.expense_id) || []
        list.push(item)
        lineItemsByExpense.set(item.expense_id, list)
      }

      type ClaimWithUser = ClaimRow
      const claimsByExpense = new Map<string, ClaimWithUser[]>()
      for (const claim of claimsData) {
        const list = claimsByExpense.get(claim.expense_id) || []
        list.push(claim)
        claimsByExpense.set(claim.expense_id, list)
      }

      const linkByExpense = new Map<string, ExpenseAllocationLink>()
      for (const link of linksData) {
        linkByExpense.set(link.expense_id, link)
      }

      const optionSelections: Record<string, string[]> = {}
      for (const sel of selectionsData) {
        if (!optionSelections[sel.option_id]) optionSelections[sel.option_id] = []
        optionSelections[sel.option_id].push(sel.user_id)
      }

      const expenses: ExpenseWithDetails[] = rawExpenses.map((expense) => ({
        ...expense,
        line_items: lineItemsByExpense.get(expense.id) || [],
        claims: claimsByExpense.get(expense.id) || [],
        allocation_link: linkByExpense.get(expense.id) || null,
        expected_participants: expense.option_id ? optionSelections[expense.option_id] || [] : [],
      }))

      return { expenses, settlements: settlementsData }
    },
    enabled: !!tripId,
  })
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export interface SplitRow {
  user_id: string
  amount: number
  split_type: ExpenseSplit['split_type']
  percentage?: number | null
  shares?: number | null
  base_currency_amount?: number | null
}

/** What `save_expense` answers. `replayed` = this exact create had already been saved (a retry or a double tap): nothing new was written. */
export interface SaveExpenseResult {
  id: string
  created: boolean
  replayed: boolean
  /** The new edit stamp; send it back as `expectedUpdatedAt` on the next edit of this expense. */
  updated_at: string
}

export interface SaveExpenseArgs {
  /** Create: the new expense's id (keep it for a retry). Edit: the id of the expense being edited. */
  clientId: string
  /** Only the keys present are written. A create needs trip_id, paid_by, amount, currency, description, payment_date. */
  expense: Record<string, unknown>
  /** The whole split (replaces the saved one), or null/undefined to leave the splits alone. */
  splits?: SplitRow[] | null
  /** Edit only: the `updated_at` the form was opened with. The database refuses the save if someone else changed the expense since. */
  expectedUpdatedAt?: string | null
}

/**
 * The ONE write for an expense and its splits: `save_expense` does both in one transaction, checks that the splits add up, that the people are on the trip,
 * the freeze and payer rules, and never replaces a stored exchange rate with nothing. Throws an Error carrying the database's plain message plus `hint` / `code`
 * (`frozen`, `stale`, `payer_locked`, `splits_dont_add_up`, `fx_rate_required`, ...).
 */
export async function saveExpense({ clientId, expense, splits = null, expectedUpdatedAt = null }: SaveExpenseArgs): Promise<SaveExpenseResult> {
  const cleaned = Object.fromEntries(Object.entries(expense).filter(([, v]) => v !== undefined))
  const { data, error } = await callRpc('save_expense', {
    p_expense: cleaned,
    p_splits: splits == null ? null : splits.map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined))),
    p_client_id: clientId,
    p_expected_updated_at: expectedUpdatedAt,
  })
  if (error) {
    if (isMissingRpc(error, 'save_expense')) throw Object.assign(new Error('Saving expenses is being updated. Wait a minute, reload the page and try again.'), { hint: 'reload' })
    throw rpcError(error)
  }
  return data as SaveExpenseResult
}

/**
 * Create an expense and its splits in one all-or-nothing call (the plain write under `useCreateExpense`). Pass the same `clientId` on a retry: the second
 * call answers `replayed` and writes nothing. Returns `{ id, description, ... }` (what the callers use for the activity line and the toast).
 */
export async function insertExpenseWithSplits(
  tripId: string,
  { expense, splits, clientId }: { expense: Omit<ExpenseInsert, 'trip_id'>; splits: SplitRow[]; clientId?: string }
) {
  const result = await saveExpense({ clientId: clientId ?? newExpenseClientId(), expense: { ...expense, trip_id: tripId }, splits })
  return { id: result.id, description: String(expense.description ?? ''), replayed: result.replayed, updated_at: result.updated_at }
}

/** The already-validated values of the one-screen expense form (amount parsed, who/what/when chosen). */
export interface CreateExpenseFormValues {
  /** The form's draft: description, currency, category, paidBy, participantIds, split mode and entries, optional manual rate. */
  draft: ExpenseWizardDraft
  /** The amount in major units (e.g. 40.5), already validated as positive. */
  amountMajor: number
  /** Stored receipt path, or null. */
  receiptUrl: string | null
  /** The trip's base currency, for the FX fields. */
  baseCurrency: string
  /** The id this expense will have. Keep it across a retry (the form keeps it in its draft) so one tap, retried, is one expense. */
  clientId?: string
}

/**
 * Create a plain-split (non-itemised) expense exactly as the one-screen form does: resolve the FX fields, build the expense row and split rows with the same
 * builders (`expenseSavePayload`), then save both in one call. A foreign-currency expense whose exchange rate cannot be found is NOT saved (`FxLookupError`).
 * Returns `{ id, description, replayed }`. The `expense_added` activity row and the cache refresh stay with the caller (`invalidateAfterCreateExpense`; on
 * failure `refreshAfterCreateExpenseError`).
 */
export async function createExpenseWithSplits(tripId: string, values: CreateExpenseFormValues) {
  const { draft, amountMajor, receiptUrl, baseCurrency, clientId } = values
  const manual = parseDecimalInput(draft.fxRateOverride ?? '', { maxDecimals: 8 })
  const fx = await resolveExpenseFxFields({
    amountMajor,
    currency: draft.currency,
    baseCurrency,
    paymentDate: draft.paymentDate,
    manualRate: manual.ok && manual.value > 0 ? manual.value : null,
  })
  if (fx.lookupFailed) throw new FxLookupError()
  const splits = buildSplitRows(draft, amountMajor, fx, baseCurrency)
  const expense = buildExpensePayload(draft, amountMajor, receiptUrl, fx, { includeParticipantIds: true })
  return insertExpenseWithSplits(tripId, { expense, splits, clientId })
}

/** Refresh what a new expense changes. Same call the hook makes. */
export function invalidateAfterCreateExpense(queryClient: QueryClient, tripId: string): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) })
}

/** After a failed expense write: refetch the true state when the database refused it (frozen, reload). Same call the hook makes. */
export function refreshAfterCreateExpenseError(queryClient: QueryClient, tripId: string, err: unknown): void {
  refreshAfterSaveError(queryClient, tripId, err)
}

/** The refusals that mean "your copy is behind": reload the expenses so the screen shows what is really saved (on top of the freeze refusals). */
const STALE_HINTS = new Set(['stale', 'expense_exists', 'claims_closed', 'payer_locked', 'not_member'])
export function refreshAfterSaveError(queryClient: QueryClient, tripId: string, err: unknown): void {
  refreshAfterRefusal(queryClient, tripId, err)
  const hint = err && typeof err === 'object' ? (err as { hint?: unknown }).hint : null
  if (typeof hint === 'string' && STALE_HINTS.has(hint)) void queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) })
}

/** Create expense + splits (insert path from the booking editor). Pass `clientId` to make a repeat of the same save harmless. */
export function useCreateExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { expense: Omit<ExpenseInsert, 'trip_id'>; splits: SplitRow[]; clientId?: string }) => insertExpenseWithSplits(tripId, vars),
    onSuccess: () => invalidateAfterCreateExpense(queryClient, tripId),
    onError: (err) => refreshAfterCreateExpenseError(queryClient, tripId, err),
  })
}

/**
 * Edit an expense (and, unless `skipSplits`, replace its splits) in one all-or-nothing call. `expectedUpdatedAt` is the stamp the form was opened with: if
 * someone else saved in between, the database refuses with `stale` and nothing is written. Only the keys in `expense` are written, so an edit that does not
 * touch the exchange rate sends no rate fields and the stored rate stays. The splits are the WHOLE new split: people left out are removed.
 */
export function useUpdateExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      expenseId,
      expense,
      splits,
      expectedUpdatedAt,
      skipSplits,
    }: {
      expenseId: string
      expense: Record<string, unknown>
      splits?: SplitRow[]
      expectedUpdatedAt: string
      /** true for itemized expenses and details-only edits, where the splits are not sent */
      skipSplits?: boolean
    }) => {
      if (!expectedUpdatedAt) throw new Error('This expense could not be checked against the saved copy. Reload the page and try again.')
      return saveExpense({ clientId: expenseId, expense, splits: skipSplits ? null : splits ?? null, expectedUpdatedAt })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) }),
    onError: (err) => refreshAfterSaveError(queryClient, tripId, err),
  })
}

/** Pending-state (non-optimistic) delete. */
export function useDeleteExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (expenseId: string) => {
      const { data, error } = await supabase.from('expenses').delete().eq('id', expenseId).select('id')
      if (error) throw error
      assertRowsAffected(data, "You don't have permission to delete this expense, or it no longer exists.")
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) }),
    onError: (err) => refreshAfterRefusal(queryClient, tripId, err),
  })
}

/**
 * Create an itemized (AI-parsed receipt) expense: expense row (status
 * 'unallocated', ai_parsed true) + line items + a shareable allocation
 * link, with cleanup-on-failure mirroring ItemizedSplitWizard's try/catch
 * rollback (orphaned expense/line-items/link deleted if any step fails).
 */
export function useCreateItemizedExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      expense,
      lineItems,
      allocationCode,
      createdBy,
    }: {
      expense: Omit<ExpenseInsert, 'trip_id'>
      lineItems: Omit<TablesInsert<'expense_line_items'>, 'expense_id'>[]
      allocationCode: string
      createdBy: string
    }) => {
      const { data: expenseData, error: expenseError } = await supabase
        .from('expenses')
        .insert({ trip_id: tripId, ...expense })
        .select()
        .single()
      if (expenseError) throw expenseError

      try {
        const rows: TablesInsert<'expense_line_items'>[] = lineItems.map((item) => ({
          expense_id: expenseData.id,
          ...item,
        }))
        const { error: lineItemsError } = await supabase.from('expense_line_items').insert(rows)
        if (lineItemsError) throw lineItemsError

        const { error: linkError } = await supabase.from('expense_allocation_links').insert({
          expense_id: expenseData.id,
          trip_id: tripId,
          code: allocationCode,
          expires_at: null,
          created_by: createdBy,
        })
        if (linkError) throw linkError
      } catch (innerError) {
        await supabase.from('expense_allocation_links').delete().eq('expense_id', expenseData.id)
        await supabase.from('expense_line_items').delete().eq('expense_id', expenseData.id)
        await supabase.from('expenses').delete().eq('id', expenseData.id)
        throw innerError
      }

      return expenseData
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) }),
    onError: (err) => refreshAfterRefusal(queryClient, tripId, err),
  })
}

/**
 * Convert an itemized expense BACK to a regular
 * equal/custom/percentage/shares split. Refuses (throws, so the caller's
 * toast surfaces it) if any items have already been claimed -- silently
 * discarding people's claims would be a correctness bug. The UI is
 * expected to gate this earlier (SplitStep's mode-change guard) so this is
 * the defensive last line, e.g. against a claim landing via the public
 * claim-link page in the moment between the guard check and save.
 */
export function useConvertFromItemizedExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      expenseId,
      expense,
      splits,
    }: {
      expenseId: string
      expense: ExpenseUpdate
      splits: SplitRow[]
    }) => {
      const { data: existingClaims, error: claimsCheckError } = await supabase
        .from('expense_item_claims')
        .select('id')
        .eq('expense_id', expenseId)
        .limit(1)
      if (claimsCheckError) throw claimsCheckError
      if (existingClaims && existingClaims.length > 0) {
        throw new Error('Items on this expense have already been claimed — remove those claims before switching off itemized split.')
      }

      const { data: updateRows, error: updateError } = await supabase
        .from('expenses')
        .update(expense)
        .eq('id', expenseId)
        .select('id')
      if (updateError) throw updateError
      assertRowsAffected(updateRows, "You don't have permission to edit this expense, or it no longer exists.")

      const { error: linkDelError } = await supabase.from('expense_allocation_links').delete().eq('expense_id', expenseId)
      if (linkDelError) throw linkDelError
      const { error: lineItemsDelError } = await supabase.from('expense_line_items').delete().eq('expense_id', expenseId)
      if (lineItemsDelError) throw lineItemsDelError

      if (splits.length > 0) {
        const rows: TablesInsert<'expense_splits'>[] = splits.map((s) => ({ expense_id: expenseId, ...s }))
        const { error: splitsError } = await supabase.from('expense_splits').upsert(rows, { onConflict: 'expense_id,user_id' })
        if (splitsError) throw splitsError
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) }),
    onError: (err) => refreshAfterRefusal(queryClient, tripId, err),
  })
}

// ---------------------------------------------------------------------------
// Receipt claims v2: RPC helpers. set_receipt_claims and share_receipt_leftovers
// are live (20261124090000): called directly, no probe. The own-claims function
// (set_my_receipt_claims) is new and still fails soft until its migration is applied.
// ---------------------------------------------------------------------------

export interface RpcError {
  code?: string
  message: string
  hint?: string
}
export async function callRpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: RpcError | null }> {
  const client = supabase as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError | null }>
  }
  return client.rpc(fn, args)
}

/**
 * True only when the database says THIS function is not there (the migration has not been applied yet). Real shapes:
 *  - PostgREST: code `PGRST202`, message "Could not find the function public.save_expense(p_client_id, ...) in the schema cache".
 *  - Postgres: code `42883`, message "function public.save_expense(jsonb, jsonb, uuid, timestamp with time zone) does not exist".
 * A different missing function, a missing table or column (`42P01`, `42703`) or any other refusal that merely contains "does not exist" is a real
 * error and must reach the person as itself, not as "being updated".
 */
export function isMissingRpc(error: RpcError | null, fn: string): boolean {
  if (!error) return false
  const msg = error.message || ''
  const name = fn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const named = new RegExp(`(^|[^\\w])(public\\.)?"?${name}"?\\s*\\(`, 'i')
  if (error.code === 'PGRST202') return new RegExp(`could not find the function\\s+(public\\.)?"?${name}"?(\\(|\\s|$)`, 'i').test(msg)
  if (error.code === '42883') return /^function\s/i.test(msg) && /does not exist/i.test(msg) && named.test(msg)
  return false
}

/** A thrown Error that carries the database's `hint` and `code` (the screens map the hint to a plain message). */
export function rpcError(error: RpcError): Error & { hint?: string; code?: string } {
  return Object.assign(new Error(error.message), { hint: error.hint, code: error.code })
}

function invalidateReceiptQueries(queryClient: ReturnType<typeof useQueryClient>, expenseId: string) {
  queryClient.invalidateQueries({ queryKey: ['expenseClaims', expenseId] })
  queryClient.invalidateQueries({ queryKey: ['expense', expenseId] })
  // ClaimPage reads from useClaimLink's ['claimLink', code] cache (we don't
  // have the share code here, so match every entry).
  queryClient.invalidateQueries({ queryKey: ['claimLink'] })
  // Trip expenses (claims included) feed the to-dos, balances and settle-up,
  // so one predicate covers the expenses / settlements / to-do snapshots.
  queryClient.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] === 'trip' && (q.queryKey[2] === 'expenses' || q.queryKey[2] === 'settlements' || q.queryKey[2] === 'actions'),
  })
}

/** Runs after a claim write succeeds OR is refused: a refusal (frozen, closed, out of date) must show the true state, not the attempt. */
function refreshAfterClaimWrite(queryClient: ReturnType<typeof useQueryClient>, expenseId: string, err: unknown) {
  invalidateReceiptQueries(queryClient, expenseId)
  if (err) {
    void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'trip' && q.queryKey[2] === 'detail' })
  }
}

/** One line's new owners. user_ids = that line shared equally between those people ([] clears it). */
export type ReceiptClaimEntry =
  | { line_item_id: string; user_ids: string[]; shared_by_all?: undefined }
  | { line_item_id: string; shared_by_all: true; user_ids?: undefined }

/**
 * "Who had what": replaces, per listed line, who is paying for it. Lines you
 * do not list are untouched, so sending only the lines that changed is safe
 * to retry. The payer and anyone who can manage the trip may do this for
 * others; anyone may do it for lines they share in.
 */
export function useSetReceiptClaims() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ expenseId, claims }: { expenseId: string; claims: ReceiptClaimEntry[] }) => {
      const { data, error } = await callRpc('set_receipt_claims', { p_expense_id: expenseId, p_claims: claims })
      if (error) throw rpcError(error)
      return data
    },
    onSettled: (_d, err, vars) => refreshAfterClaimWrite(queryClient, vars.expenseId, err),
  })
}

/** `same` repeats the last mode used for this receipt (re-run after someone edits their claims). */
export type LeftoverMode = 'everyone' | 'person' | 'payer' | 'same'

export interface LeftoverShare {
  userId: string
  /** What this person is charged from the leftovers, minor units. */
  amountMinor: number
  /** What they had already claimed, minor units (when the server says). */
  alreadyClaimedMinor: number | null
  /** Their total on the receipt afterwards, minor units (when the server says). */
  totalAfterMinor: number | null
}
export interface LeftoversResult {
  shares: LeftoverShare[]
  /** Unclaimed value being placed, minor units. */
  totalMinor: number | null
  /** An even share of the bill, minor units, when the server says. */
  evenShareMinor: number | null
  /** The one person who gets all of it (`person` / `payer` mode), when the server says (the apply preview does). */
  leftoverUserId?: string | null
}

export function normalizeLeftovers(raw: unknown, currency: string): LeftoversResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const minor = (v: unknown): number | null => (typeof v === 'number' ? toMinorUnits(v, currency) : null)
  const shares: LeftoverShare[] = []
  if (Array.isArray(obj.people)) {
    for (const item of obj.people as Array<Record<string, unknown>>) {
      const userId = item.user_id as string | undefined
      if (!userId) continue
      shares.push({
        userId,
        amountMinor: minor(item.amount) ?? 0,
        alreadyClaimedMinor: minor(item.already_claimed),
        totalAfterMinor: minor(item.total_after),
      })
    }
  }
  const leftoverUserId = typeof obj.leftover_user_id === 'string' && obj.leftover_user_id ? obj.leftover_user_id : null
  return { shares, totalMinor: minor(obj.unclaimed_total), evenShareMinor: minor(obj.even_share), leftoverUserId }
}

export interface ShareLeftoversArgs {
  expenseId: string
  mode: LeftoverMode
  /** Required for mode 'person'. */
  userId?: string | null
  /** Currency of the expense, to read amounts the server sends in major units. */
  currency?: string
}

/** Preview of who would get what (writes nothing). */
async function previewLeftovers({ expenseId, mode, userId, currency = 'GBP' }: ShareLeftoversArgs): Promise<LeftoversResult> {
  const { data, error } = await callRpc('share_receipt_leftovers', {
    p_expense_id: expenseId,
    p_mode: mode,
    p_user_id: userId ?? null,
    p_preview: true,
  })
  if (error) throw rpcError(error)
  return normalizeLeftovers(data, currency)
}

/** Query wrapper for the preview, used by the leftovers sheet. */
export function useLeftoversPreview(args: ShareLeftoversArgs | null) {
  return useQuery({
    queryKey: ['leftoversPreview', args?.expenseId, args?.mode, args?.userId ?? null] as const,
    queryFn: () => previewLeftovers(args as ShareLeftoversArgs),
    enabled: !!args && (args.mode !== 'person' || !!args.userId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

/**
 * Places a receipt's unclaimed value on people for real (payer / managers).
 * `mutateAsync({ expenseId, mode: 'everyone' | 'person' | 'payer', userId? })`
 * resolves to the same shape the preview returns. Used by the leftovers sheet
 * and by the Freeze dialog.
 */
export function useShareLeftovers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ expenseId, mode, userId, currency = 'GBP' }: ShareLeftoversArgs): Promise<LeftoversResult> => {
      const { data, error } = await callRpc('share_receipt_leftovers', {
        p_expense_id: expenseId,
        p_mode: mode,
        p_user_id: userId ?? null,
        p_preview: false,
      })
      if (error) throw rpcError(error)
      return normalizeLeftovers(data, currency)
    },
    onSettled: (_d, err, vars) => refreshAfterClaimWrite(queryClient, vars.expenseId, err),
  })
}

/** One line of `set_my_receipt_claims`: the caller's own whole-unit quantity on that line (0 takes them off it). */
export interface OwnClaimLine {
  line_item_id: string
  quantity: number
}

/**
 * The lines to send to `set_my_receipt_claims`: every line the person touched (`lineItemIds`) with the quantity they now hold there
 * (0 = take them off). The server works out what it costs; the client sends quantities only.
 */
export function buildOwnClaimLines(
  claims: ReadonlyArray<{ line_item_id: string; quantity_claimed: number }>,
  lineItemIds: ReadonlyArray<string>
): OwnClaimLine[] {
  const qty = new Map<string, number>()
  for (const c of claims) qty.set(c.line_item_id, (qty.get(c.line_item_id) ?? 0) + c.quantity_claimed)
  return [...new Set([...lineItemIds, ...qty.keys()])].map((id) => ({ line_item_id: id, quantity: qty.get(id) ?? 0 }))
}

type SaveItemClaimsVars = {
  expenseId: string
  /** The lines being replaced (shared and leftover rows on other lines are left alone). */
  lineItemIds: string[]
  /** The whole-unit claims the person now holds on those lines (any line in lineItemIds with none is taken off). Quantities only: the database works out the cost. */
  claims: Array<{ line_item_id: string; quantity_claimed: number }>
}

/**
 * Save a person's OWN whole-unit claims (the steppers on the claim page). Only the lines in `lineItemIds` are replaced.
 *
 * Goes through `set_my_receipt_claims(p_expense_id, p_lines)` and nothing else: the database computes what each unit costs, keeps any leftover part on the
 * row, takes the locks, applies the frozen / closed / overclaim rules and refreshes the receipt status. A refusal comes back as `hint` (frozen, claims_closed,
 * ...) and nothing is changed. (The old direct table writes with amounts computed in the browser are gone.)
 *
 * Whether the save works or is refused, the claim page, expenses, balances and to-dos are refetched so the screen shows the true state.
 */
export function useSetMyReceiptClaims() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (vars: SaveItemClaimsVars) => {
      const lines = buildOwnClaimLines(vars.claims, vars.lineItemIds)
      if (lines.length === 0) return null
      const { data, error } = await callRpc('set_my_receipt_claims', { p_expense_id: vars.expenseId, p_lines: lines })
      if (error) throw rpcError(error)
      return data
    },
    onSettled: (_data, err, vars) => refreshAfterClaimWrite(queryClient, vars.expenseId, err),
  })
}
