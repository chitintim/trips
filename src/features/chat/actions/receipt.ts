/** Cards for my part of an itemised receipt: claim my items, and "I wasn't there". Rules and amounts as the claim page. */
import { claimAmountMinor, type ClaimRow, type LineRow } from '../../expenses/claims/claimMath'
import { taggedUserIds } from '../../expenses/claims/claimPeople'
import { claimOwnAmount, claimOwnQuantity, hasOwnClaim } from '../../expenses/lib/balances'
import { invalidateReceiptQueries, type ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { toMinorUnits } from '../../../lib/money'
import type { ClaimItemsParams, NotThereParams } from '../lib/payload'
import type { ActionModule, CardView, ExecCtx, LiveData } from './types'
import { formatDeadline, isInt, isNonEmptyStr, isObj, money } from './common'

const FROZEN = 'Balances are frozen, so who had what can’t change.'
const NOT_LOADED = "Couldn't load that receipt. Check your connection and try again."

const receiptOf = (live: LiveData, id: string) => live.money?.expenses.find((e) => e.id === id)
const titleOf = (e: ExpenseWithDetails | undefined, preview: Record<string, unknown>) =>
  (e?.vendor_name || e?.description || (typeof preview.receipt_title === 'string' ? preview.receipt_title : '') || 'the receipt').trim()
const columns = (e: ExpenseWithDetails) => e as unknown as { claims_sent_at?: string | null; claim_deadline?: string | null; claims_closed_at?: string | null; leftover_mode?: string | null; leftover_user_id?: string | null }
const rowsOf = (e: ExpenseWithDetails, lineId: string) => (e.claims as ClaimRow[]).filter((c) => c.line_item_id === lineId)
const lineName = (l: LineRow | undefined) => (l?.name_english || l?.name_original || '').trim() || 'an unnamed item'
const myQuantity = (e: ExpenseWithDetails, lineId: string, userId: string) =>
  rowsOf(e, lineId).filter((c) => c.user_id === userId).reduce((a, c) => a + Math.max(0, claimOwnQuantity(c)), 0)
const responseOf = (live: LiveData, expenseId: string) =>
  (live.money?.responses.find((r) => r.expense_id === expenseId && r.user_id === live.userId)?.response ?? null) as 'done' | 'not_there' | null

function onReceipt(e: ExpenseWithDetails, live: LiveData): boolean {
  if (!live.participants) return true
  return taggedUserIds(e, live.participants, e.claims as ClaimRow[], {
    confirmationEnabled: live.trip?.confirmation_enabled === true,
    responses: live.money?.responses.filter((r) => r.expense_id === e.id) ?? [],
    lineItems: e.line_items as LineRow[],
  }).has(live.userId)
}

/** What a line costs me at `quantity`, by the same sum the claim page shows (and the database stores). */
function costMinor(e: ExpenseWithDetails, line: LineRow, quantity: number, userId: string): number {
  const others = rowsOf(e, line.id)
    .filter((c) => c.user_id !== userId)
    .map((c) => ({ quantity_claimed: claimOwnQuantity(c), amount_owed: claimOwnAmount(c) }))
  return claimAmountMinor(line, quantity, others, e.currency)
}

/** Everything I would owe on the receipt after the change: the changed lines, plus what I already hold on the others. */
function totalMinor(e: ExpenseWithDetails, params: ClaimItemsParams, userId: string): number {
  const changed = new Map(params.lines.map((l) => [l.line_item_id, l.quantity]))
  let total = 0
  for (const line of e.line_items as LineRow[]) {
    const q = changed.get(line.id)
    if (q !== undefined) total += costMinor(e, line, q, userId)
    else total += rowsOf(e, line.id).filter((c) => c.user_id === userId).reduce((a, c) => a + toMinorUnits(c.amount_owed, e.currency), 0)
  }
  return total
}

/** Every trip's expense read (claims and replies hang off it) and any open claim page. */
function refreshReceipts(ctx: ExecCtx): void {
  invalidateReceiptQueries(ctx.queryClient, '')
  void ctx.queryClient.invalidateQueries({ queryKey: ['expenseClaims'] })
  void ctx.queryClient.invalidateQueries({ queryKey: ['expense'] })
}

const c = (a: { params: Record<string, unknown> }) => a.params as unknown as ClaimItemsParams

export const claimItemsModule: ActionModule = {
  undoInReview: true,

  validate(x) {
    return (
      isNonEmptyStr(x.expense_id) &&
      Array.isArray(x.lines) &&
      x.lines.length > 0 &&
      x.lines.length <= 30 &&
      x.lines.every((l) => isObj(l) && isNonEmptyStr(l.line_item_id) && isInt(l.quantity) && l.quantity >= 0)
    )
  },

  view(action, live): CardView {
    const params = c(action)
    const e = receiptOf(live, params.expense_id)
    const title = titleOf(e, action.preview)
    const stored = Array.isArray(action.preview.lines) ? (action.preview.lines as Array<{ line_item_id?: string; name?: string }>) : []
    const lines = params.lines.map((l) => {
      const li = e ? (e.line_items as LineRow[]).find((x) => x.id === l.line_item_id) : undefined
      const name = li ? lineName(li) : stored.find((s) => s.line_item_id === l.line_item_id)?.name ?? 'an item'
      if (l.quantity === 0) return `Take me off ${name}`
      return `${l.quantity} × ${name}${e && li ? `: ${money(costMinor(e, li, l.quantity, live.userId), e.currency)}` : ''}`
    })
    const total = e && action.status === 'proposed' ? money(totalMinor(e, params, live.userId), e.currency) : null
    const deadline = e ? columns(e).claim_deadline : null
    return {
      icon: 'receipt',
      title: 'What you had',
      rows: [
        { label: 'Receipt', value: title, quoted: true },
        { label: 'You had', value: '', lines },
        ...(total ? [{ label: 'You’ll owe', value: `${total} on this receipt` }] : []),
        ...(deadline ? [{ label: 'Reply by', value: formatDeadline(deadline, live.tripZone) }] : []),
      ],
      line: `Put you down for ${lines.join(', ')} on ${title}`,
      confirmLabel: 'Save what I had',
      notes: ['Anything nobody picks may be shared out later, which can add to what you owe.'],
    }
  },

  recheck(action, live) {
    const params = c(action)
    if (live.frozen) return FROZEN
    if (!live.money) return null
    const e = receiptOf(live, params.expense_id)
    if (!e) return 'That receipt is no longer there.'
    if (columns(e).claims_closed_at) return 'That receipt has been closed.'
    if (e.paid_by !== live.userId && !live.canManage && !onReceipt(e, live)) return 'You’re not on that receipt.'
    if (params.lines.every((l) => Math.abs(myQuantity(e, l.line_item_id, live.userId) - l.quantity) < 0.004)) return 'That is already saved on the receipt.'
    const basis = isObj(action.basis.my_quantities) ? action.basis.my_quantities : {}
    for (const want of params.lines) {
      const li = (e.line_items as LineRow[]).find((x) => x.id === want.line_item_id)
      if (!li) return 'The receipt’s items have changed.'
      if (li.shared_by_all) return 'One of those items is now shared by everyone.'
      const mine = myQuantity(e, li.id, live.userId)
      if (typeof basis[li.id] === 'number' && Math.abs(mine - (basis[li.id] as number)) > 0.004) return 'What you have down has changed.'
      if (mine > 0 && rowsOf(e, li.id).some((r) => r.user_id === live.userId && r.source === 'shared' && hasOwnClaim(r))) return 'Somebody has split one of those with you since.'
      const others = rowsOf(e, li.id).filter((r) => r.user_id !== live.userId).reduce((a, r) => a + claimOwnQuantity(r), 0)
      if (want.quantity > Math.floor(Math.max(0, li.quantity - others) + 0.005)) return `There isn’t that much of ${lineName(li)} left.`
    }
    return null
  },

  async execute(action, ctx) {
    const params = c(action)
    const e = receiptOf(ctx.live(), params.expense_id)
    if (!e) throw new Error(NOT_LOADED)
    const before = params.lines.map((l) => ({ line_item_id: l.line_item_id, quantity: myQuantity(e, l.line_item_id, ctx.userId) }))
    await save(params.expense_id, params.lines, ctx)
    return { result: { undo: { lines: before }, after: params.lines }, doneText: 'Saved what you had.' }
  },

  undoBlocked(action, live) {
    const params = c(action)
    if (live.frozen) return FROZEN
    if (!live.money) return null
    const e = receiptOf(live, params.expense_id)
    if (!e) return 'That receipt is no longer there.'
    if (columns(e).claims_closed_at) return 'That receipt has been closed.'
    const same = params.lines.every((l) => Math.abs(myQuantity(e, l.line_item_id, live.userId) - l.quantity) < 0.004)
    return same ? null : 'What you have down has changed since, so it is left as it is.'
  },

  async undo(action, ctx) {
    const d = action.result?.undo
    if (!isObj(d) || !Array.isArray(d.lines)) throw new Error('Nothing to undo.')
    await save(c(action).expense_id, d.lines as ClaimItemsParams['lines'], ctx)
  },

  invalidate(ctx) {
    refreshReceipts(ctx)
  },
}

async function save(expenseId: string, lines: ClaimItemsParams['lines'], ctx: ExecCtx): Promise<void> {
  await ctx.deps.saveMyReceiptClaims({
    expenseId,
    lineItemIds: lines.map((l) => l.line_item_id),
    claims: lines.filter((l) => l.quantity > 0).map((l) => ({ line_item_id: l.line_item_id, quantity_claimed: l.quantity })),
  })
}

const n = (a: { params: Record<string, unknown> }) => a.params as unknown as NotThereParams

export const notThereModule: ActionModule = {
  undoInReview: true,

  validate: (x) => isNonEmptyStr(x.expense_id),

  view(action, live) {
    const e = receiptOf(live, n(action).expense_id)
    const title = titleOf(e, action.preview)
    const deadline = e ? columns(e).claim_deadline : null
    return {
      icon: 'receipt',
      title: 'Say you weren’t there',
      rows: [
        { label: 'Receipt', value: title, quoted: true },
        { label: 'Your reply', value: 'I wasn’t there' },
        ...(deadline ? [{ label: 'Reply by', value: formatDeadline(deadline, live.tripZone) }] : []),
      ],
      line: `Say you weren’t there for ${title}`,
      confirmLabel: 'I wasn’t there',
      notes: ['You won’t be charged a share of this receipt.'],
    }
  },

  recheck(action, live) {
    const { expense_id } = n(action)
    if (live.frozen) return FROZEN
    if (!live.money) return null
    const e = receiptOf(live, expense_id)
    if (!e) return 'That receipt is no longer there.'
    const col = columns(e)
    if (col.claims_closed_at) return 'That receipt has been closed.'
    if (col.claim_deadline && Date.parse(col.claim_deadline) <= (live.now ?? new Date()).getTime()) return 'The time to reply has passed.'
    if (responseOf(live, expense_id) === 'not_there') return 'You’ve already said you weren’t there.'
    if (responseOf(live, expense_id) !== (action.basis.previous_response ?? null)) return 'Your reply has changed.'
    if (e.paid_by === live.userId) return 'You paid for it, so you are on it.'
    const table = new Set((e.line_items as LineRow[]).filter((l) => l.shared_by_all).map((l) => l.id))
    if ((e.claims as ClaimRow[]).some((r) => r.user_id === live.userId && !table.has(r.line_item_id) && hasOwnClaim(r))) return 'You have items down on it now. Take those off first.'
    return null
  },

  async execute(action, ctx) {
    const { expense_id } = n(action)
    const e = receiptOf(ctx.live(), expense_id)
    if (!e) throw new Error(NOT_LOADED)
    const previous = responseOf(ctx.live(), expense_id)
    await ctx.deps.replyToReceipt({ expenseId: expense_id, response: 'not_there', deadline: columns(e).claim_deadline })
    return { result: { previous }, doneText: "You've said you weren't there." }
  },

  undoBlocked(action, live) {
    const { expense_id } = n(action)
    if (live.frozen) return FROZEN
    if (!live.money) return null
    const e = receiptOf(live, expense_id)
    if (!e) return 'That receipt is no longer there.'
    if (columns(e).claims_closed_at) return 'That receipt has been closed.'
    return responseOf(live, expense_id) === 'not_there' ? null : 'Your reply has changed since, so it is left as it is.'
  },

  async undo(action, ctx) {
    const previous = action.result?.previous === 'done' ? 'done' : null
    await ctx.deps.replyToReceipt({ expenseId: n(action).expense_id, response: previous })
  },

  invalidate(ctx) {
    refreshReceipts(ctx)
  },
}
