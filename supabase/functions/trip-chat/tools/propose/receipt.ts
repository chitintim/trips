/**
 * propose_claim_items / propose_not_there: MY part of an itemised receipt. The rules are those of the database functions the
 * claim page calls (set_my_receipt_claims, respond_to_receipt) plus the page's own (whole units only, shared and fractional
 * shares are changed with the share picker, "I wasn't there" only once the receipt was sent to the table). A card that the
 * database would refuse is refused here instead. Executors: saveMyReceiptClaims / replyToReceipt.
 */
import { z } from 'npm:zod@3'
import { isItemizedExpense } from '../../../_shared/money/balances.ts'
import type { ExpenseWithDetails } from '../../../_shared/money/balanceTypes.ts'
import { getCurrencyExponent } from '../../../_shared/money/currencyExponent.ts'
import { receiptPeopleIds } from '../../../_shared/todos/computeTodos.ts'
import type { SnapshotData } from '../../../_shared/todos/snapshot.ts'
import { loadData } from '../read/shared.ts'
import { refuse, type ToolCtx, type ToolModule, type ToolResult } from '../types.ts'
import type { ClaimItemsBasis, ClaimItemsParams, ClaimItemsPreview, NotThereBasis, NotThereParams, NotTherePreview } from './cards.ts'
import { baseBasis, gate, parseInput, storeProposal, tripState, uuid } from './common.ts'
import { formatMinor } from './money.ts'

const LOAD_FAILED = 'I could not read that receipt just now. Try again in a moment.'
const openClaim = (id: string) => `Offer open_screen with target "claim" and id "${id}".`

type Claim = ExpenseWithDetails['claims'][number] & { source?: string | null; leftover_quantity?: number | null; leftover_amount?: number | null }
const ownQty = (c: Claim) => c.quantity_claimed - (c.leftover_quantity ?? 0)
const cents = (n: number) => Math.round(n * 100)

interface Receipt {
  data: SnapshotData
  e: ExpenseWithDetails & { claim_deadline?: string | null; claims_sent_at?: string | null; claims_closed_at?: string | null; leftover_mode?: string | null; leftover_user_id?: string | null }
  title: string
  response: 'done' | 'not_there' | null
  onReceipt: boolean
  deadlinePassed: boolean
}

/** The receipt and what the database would check about it, or the refusal to hand back. */
async function loadReceipt(ctx: ToolCtx, expenseId: string): Promise<Receipt | ToolResult> {
  const data = await loadData(ctx)
  if (!data) return refuse(LOAD_FAILED)
  const e = data.expenses.find((x) => x.id === expenseId) as Receipt['e'] | undefined
  if (!e) return refuse('That expense is not on this trip. Use list_expenses to find the right one.')
  if (!isItemizedExpense(e)) return refuse('That expense is not an itemised receipt, so there are no items to claim.')
  if (getCurrencyExponent(e.currency) > 2) return refuse(`Receipts in ${e.currency} can't be split between people in the app yet.`)
  const state = await tripState(ctx)
  if (state.frozen) return refuse('Balances are frozen on this trip, so who had what cannot change. An organiser can unfreeze them in Settle up.')
  if (e.claims_closed_at) return refuse(`The leftovers on that receipt have been shared, so it is closed. The person who paid can reopen it. ${openClaim(e.id)}`)
  const responses = data.claimResponses.rows.filter((r) => r.expense_id === e.id)
  const response = (responses.find((r) => r.user_id === ctx.userId)?.response ?? null) as Receipt['response']
  const people = receiptPeopleIds(
    { paid_by: e.paid_by, participant_ids: e.participant_ids, claims: e.claims as never, line_items: e.line_items as never, responses },
    data.participants,
    data.trip.confirmation_enabled === true,
    new Set(data.allParticipants.map((p) => p.user_id)),
  )
  const deadline = e.claim_deadline ? new Date(e.claim_deadline).getTime() : null
  return {
    data,
    e,
    title: (e.vendor_name || e.description || 'Receipt').trim(),
    response,
    onReceipt: people.has(ctx.userId),
    deadlinePassed: !!e.claims_sent_at && deadline !== null && deadline <= ctx.now.getTime(),
  }
}

const isResult = (r: Receipt | ToolResult): r is ToolResult => 'content' in r

const lineName = (l: ExpenseWithDetails['line_items'][number]) => (l.name_english || l.name_original || '').trim() || 'an unnamed item'

// ---------------------------------------------------------------------------
// claim items
// ---------------------------------------------------------------------------

const ClaimInput = z
  .object({
    expense_id: uuid,
    lines: z.array(z.object({ line_item_id: uuid, quantity: z.number().int().min(0).max(99) }).strict()).min(1).max(30),
  })
  .strict()

export const claimItemsSchema = {
  type: 'object',
  properties: {
    expense_id: { type: 'string', format: 'uuid', description: 'The itemised receipt (from list_expenses).' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          line_item_id: { type: 'string', format: 'uuid', description: 'The line id from get_receipt.' },
          quantity: { type: 'integer', description: 'How many of this item the person had IN TOTAL (whole number; 0 takes them off it).' },
        },
        required: ['line_item_id', 'quantity'],
        additionalProperties: false,
      },
      description: 'Only the lines the person mentioned.',
    },
  },
  required: ['expense_id', 'lines'],
  additionalProperties: false,
}

async function runClaim(raw: unknown, ctx: ToolCtx): Promise<ToolResult> {
  const blocked = gate(ctx, 'money')
  if (blocked) return blocked
  const parsed = parseInput(ClaimInput, raw)
  if (!parsed.ok) return parsed.result
  const v = parsed.data
  const r = await loadReceipt(ctx, v.expense_id)
  if (isResult(r)) return r
  const { e } = r
  const canRecord = e.paid_by === ctx.userId || ctx.me.canManageTrip
  if (!canRecord && !r.onReceipt) {
    return refuse(
      r.response === 'not_there'
        ? `You said you weren't there for that receipt. Undo that on the receipt first. ${openClaim(e.id)}`
        : `You're not on that receipt, so you can't claim items on it. The person who paid can add you. ${openClaim(e.id)}`,
    )
  }
  if (new Set(v.lines.map((l) => l.line_item_id)).size !== v.lines.length) return refuse('Each line can appear once.')

  const exp = 10 ** getCurrencyExponent(e.currency)
  const minor = (n: number) => Math.round(n * exp)
  const changed: ClaimItemsParams['lines'] = []
  const preview: ClaimItemsPreview['lines'] = []
  const basisQty: Record<string, number> = {}
  for (const want of v.lines) {
    const li = e.line_items.find((x) => x.id === want.line_item_id)
    if (!li) return refuse('One of those lines is not on this receipt. Use the line ids from get_receipt, and ask which item they mean if it is not clear.')
    const name = lineName(li)
    if (li.shared_by_all) return refuse(`"${name}" is shared by everyone, so it is not claimed by hand.`)
    const rows = (e.claims as Claim[]).filter((c) => c.line_item_id === li.id)
    const mine = rows.find((c) => c.user_id === ctx.userId)
    const current = mine ? Math.max(0, ownQty(mine)) : 0
    if (cents(current) === cents(want.quantity)) continue
    if (current > 0 && (mine!.source === 'shared' || Math.abs(current - Math.round(current)) >= 0.005)) {
      return refuse(`Your part of "${name}" is a shared or part share, which is changed with the share picker on the receipt. ${openClaim(e.id)}`)
    }
    const others = rows.filter((c) => c.user_id !== ctx.userId)
    const othersQty = others.reduce((a, c) => a + ownQty(c), 0)
    const free = Math.max(0, Math.floor(li.quantity - othersQty + 0.005))
    if (want.quantity > free) {
      return refuse(
        `There ${free === 1 ? 'is 1' : `are ${free}`} of "${name}" left for you to claim (${li.quantity} on the receipt, the rest is taken). If they shared it, that is done with the share picker. ${openClaim(e.id)}`,
      )
    }
    const othersMinor = others.reduce((a, c) => a + minor(c.amount_owed - (c.leftover_amount ?? 0)), 0)
    const total = minor(li.total_amount)
    const owes = want.quantity === 0 ? 0 : li.quantity - othersQty - want.quantity < 0.001 ? Math.max(0, total - othersMinor) : Math.round((total / li.quantity) * want.quantity)
    changed.push({ line_item_id: li.id, quantity: want.quantity })
    preview.push({ line_item_id: li.id, name, quantity: want.quantity, previous: current, amount_text: formatMinor(owes, e.currency) })
    basisQty[li.id] = current
  }
  if (changed.length === 0) return refuse('That is already what you have down on this receipt.')

  const state = await tripState(ctx)
  const params: ClaimItemsParams = { expense_id: e.id, lines: changed }
  const card: ClaimItemsPreview = { receipt_title: r.title, currency: e.currency, lines: preview }
  const basis: ClaimItemsBasis = { ...baseBasis(ctx, state), my_quantities: basisQty }
  return storeProposal(ctx, { kind: 'claim_items', params, preview: card, basis, requires: 'review' })
}

export const proposeClaimItems: ToolModule = {
  name: 'propose_claim_items',
  description:
    'Suggest recording what the PERSON THEMSELVES had on an itemised receipt ("I had the ramen and one beer"). First call get_receipt and use its line ids; never invent an item. If it is not clear which line they mean (two similar items, or no match), ask them and propose nothing. quantity is their whole-unit total on that line. Never for someone else. Nothing changes until they approve the card.',
  statusLabel: 'Preparing your items…',
  inputSchema: claimItemsSchema,
  run: runClaim,
}

// ---------------------------------------------------------------------------
// "I wasn't there"
// ---------------------------------------------------------------------------

const NotThereInput = z.object({ expense_id: uuid }).strict()

export const notThereSchema = {
  type: 'object',
  properties: { expense_id: { type: 'string', format: 'uuid', description: 'The itemised receipt (from list_expenses).' } },
  required: ['expense_id'],
  additionalProperties: false,
}

async function runNotThere(raw: unknown, ctx: ToolCtx): Promise<ToolResult> {
  const blocked = gate(ctx, 'money')
  if (blocked) return blocked
  const parsed = parseInput(NotThereInput, raw)
  if (!parsed.ok) return parsed.result
  const r = await loadReceipt(ctx, parsed.data.expense_id)
  if (isResult(r)) return r
  const { e } = r
  if (e.paid_by === ctx.userId) return refuse('You paid for that receipt, so you are always on it.')
  if (r.response === 'not_there') return refuse("You have already said you weren't there.")
  if (!r.onReceipt) return refuse("You're not on that receipt, so there is nothing to say.")
  if (!e.claims_sent_at || !r.data.claimResponses.available) return refuse(`"I wasn't there" is offered once the receipt has been sent to everyone to claim. ${openClaim(e.id)}`)
  if (r.deadlinePassed) return refuse('The time to reply to that receipt has passed.')
  const claims = e.claims as Claim[]
  const tableLines = new Set(e.line_items.filter((l) => l.shared_by_all).map((l) => l.id))
  if (claims.some((c) => c.user_id === ctx.userId && !tableLines.has(c.line_item_id) && ownQty(c) > 0.0001)) {
    return refuse(`You have items down on that receipt. Take those off first (propose_claim_items with quantity 0), then say you weren't there. ${openClaim(e.id)}`)
  }
  if (e.leftover_mode === 'person' && e.leftover_user_id === ctx.userId && claims.some((c) => c.user_id === ctx.userId && ((c.leftover_quantity ?? 0) > 0 || (c.leftover_amount ?? 0) > 0))) {
    return refuse(`The leftovers on that receipt were given to you, so you can't say you weren't there. Ask the person who paid. ${openClaim(e.id)}`)
  }
  const state = await tripState(ctx)
  const params: NotThereParams = { expense_id: e.id }
  const preview: NotTherePreview = { receipt_title: r.title }
  const basis: NotThereBasis = { ...baseBasis(ctx, state), previous_response: r.response }
  return storeProposal(ctx, { kind: 'not_there', params, preview, basis, requires: 'review' })
}

export const proposeNotThere: ToolModule = {
  name: 'propose_not_there',
  description:
    'Suggest replying "I wasn\'t there" for the PERSON THEMSELVES on an itemised receipt that was sent out to claim, so they are not charged a share of it. Never for someone else. Nothing changes until they approve the card.',
  statusLabel: 'Preparing your reply…',
  inputSchema: notThereSchema,
  run: runNotThere,
}
