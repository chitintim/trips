/**
 * AI proposals & human-approval layer (plan §13, "AI proposals & human
 * approval layer"; backing table: public.ai_proposals, migration
 * 20260706153414_v2_additions.sql).
 *
 * A ProposedAction is one item in a batch of AI-drafted changes (from
 * trip-chat, ingest, or reorganize-plan) that a human must review before
 * anything is applied. Deletes are never auto-applied -- `delete_request`
 * only ever carries a reference for a human to act on, never executes by
 * itself.
 *
 * Applying an approved proposal happens under the approving user's own
 * JWT/RLS (see the ai_proposals RLS policies) -- this contract only
 * describes the shape of the drafted batch, not execution privileges.
 */
import { z } from 'npm:zod@3'
import { UuidSchema, DateOnlySchema, isRecord } from './common.ts'

/** A 24-hour clock time, "19:00" (seconds are tolerated, "19:00:00", because the database prints them that way). Anything else ("7pm", "evening") would only fail at the database when approved, so it is refused here. */
const TimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use a 24-hour time such as 19:00')

/** Caller-supplied key so re-applying the same proposal batch is a no-op. */
const IdempotencyKeySchema = z.string().min(1).max(128)

/**
 * Some actions need to point at an entity that doesn't have a real database
 * id yet because ANOTHER action earlier in the SAME proposal batch is what
 * creates it (e.g. reorganize-plan's "Ski pack" case: a create_section
 * action for a new personal-picks catalog, immediately followed by several
 * create_option actions that belong under it). Rather than inventing a
 * nested/tree-shaped action format, a referencing field may carry either a
 * real UUID (the common case -- an entity that already exists) or the
 * string `ref:<idempotency_key>` pointing at the idempotency_key of a
 * create_section action elsewhere in the batch. Resolution happens at
 * apply time (see applyProposal.ts's resolveRef): the reviewing UI tracks
 * which idempotency_keys have already been applied and to what real id,
 * and substitutes it in. Referencing an action that hasn't been applied
 * yet (or was discarded) fails loudly on that card rather than silently
 * doing nothing.
 */
const RefOrUuidSchema = z.union([UuidSchema, z.string().regex(/^ref:[A-Za-z0-9_-]{1,128}$/)])

/** Arbitrary jsonb merge-patch (see options.metadata / planning_sections.metadata conventions in decisionShapes.ts / optionMetadata.ts). Applied as a shallow spread over the current value, never a wholesale replace. */
const MetadataPatchSchema = z.record(z.string(), z.unknown())

export const CreateEventActionSchema = z.object({
  type: z.literal('create_event'),
  idempotency_key: IdempotencyKeySchema,
  trip_id: UuidSchema,
  title: z.string().min(1).max(200),
  event_date: DateOnlySchema,
  start_time: TimeOfDaySchema.nullable().optional(),
  end_time: TimeOfDaySchema.nullable().optional(),
  all_day: z.boolean().optional(),
  category: z
    .enum(['flight', 'accommodation', 'transport', 'activity', 'dining', 'transfer', 'meeting_point', 'free_time', 'other'])
    .optional(),
  location: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
})

export const CreateOptionActionSchema = z.object({
  type: z.literal('create_option'),
  idempotency_key: IdempotencyKeySchema,
  /** A real section id, or `ref:<idempotency_key>` of a create_section action earlier in this same batch. */
  section_id: RefOrUuidSchema,
  title: z.string().min(1).max(200),
  description: z.string().nullable().optional(),
  price: z.number().nullable().optional(),
  currency: z.string().length(3).nullable().optional(),
  price_type: z.enum(['per_person_fixed', 'total_split', 'per_person_tiered']).optional(),
})

export const CreateBookingDraftActionSchema = z.object({
  type: z.literal('create_booking_draft'),
  idempotency_key: IdempotencyKeySchema,
  trip_id: UuidSchema,
  option_id: UuidSchema.nullable().optional(),
  title: z.string().min(1).max(200),
  vendor: z.string().nullable().optional(),
  confirmation_ref: z.string().nullable().optional(),
  amount: z.number().nullable().optional(),
  currency: z.string().length(3).nullable().optional(),
  booking_date: DateOnlySchema.nullable().optional(),
  cancellation_deadline: z.string().datetime({ offset: true }).nullable().optional(),
})

export const CreateExpenseDraftActionSchema = z.object({
  type: z.literal('create_expense_draft'),
  idempotency_key: IdempotencyKeySchema,
  trip_id: UuidSchema,
  description: z.string().min(1).max(500),
  amount: z.number().positive(),
  currency: z.string().length(3),
  paid_by: UuidSchema.nullable().optional(),
  payment_date: DateOnlySchema.optional(),
  category: z.enum(['accommodation', 'transport', 'food', 'activities', 'equipment', 'other']).optional(),
  participant_ids: z.array(UuidSchema).optional(),
})

export const UpdateEventActionSchema = z.object({
  type: z.literal('update_event'),
  idempotency_key: IdempotencyKeySchema,
  event_id: UuidSchema,
  title: z.string().min(1).max(200).optional(),
  event_date: DateOnlySchema.optional(),
  start_time: TimeOfDaySchema.nullable().optional(),
  end_time: TimeOfDaySchema.nullable().optional(),
  location: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
})

/**
 * Updates an existing option in place -- the "matrix-of-bundles -> catalog
 * with variants" and "prose-fact extraction" moves (UPGRADE_MASTER_PLAN.md
 * §13 build brief) both lean on this rather than delete+recreate.
 * `metadata_patch` is MERGED into `options.metadata` (pricing/variants/
 * price_tiers/date hints), never a wholesale replace -- see
 * applyProposal.ts's update_option apply path.
 */
export const UpdateOptionActionSchema = z.object({
  type: z.literal('update_option'),
  idempotency_key: IdempotencyKeySchema,
  option_id: UuidSchema,
  title: z.string().min(1).max(200).optional(),
  description: z.string().nullable().optional(),
  price: z.number().nullable().optional(),
  currency: z.string().length(3).nullable().optional(),
  metadata_patch: MetadataPatchSchema.optional(),
})

/**
 * Creates a new planning_sections row. `title` is the QUESTION wording
 * (UX_REDESIGN.md Part 4 "Decisions: questions, not sections" -- e.g. "How
 * are we getting there?", not a label like "Transport"). `decision_shape`
 * picks group-vote vs personal-picks-catalog (UX_REDESIGN.md Part 5).
 */
export const CreateSectionActionSchema = z.object({
  type: z.literal('create_section'),
  idempotency_key: IdempotencyKeySchema,
  trip_id: UuidSchema,
  title: z.string().min(1).max(200),
  section_type: z.enum(['accommodation', 'flights', 'transport', 'equipment', 'insurance', 'activities', 'lessons']),
  decision_shape: z.enum(['vote', 'personal']),
  vote_deadline: z.string().datetime({ offset: true }).nullable().optional(),
  voting_method: z.enum(['single', 'approval', 'ranked']).optional(),
})

/** Updates an existing section's question wording/description/deadline, or merges into its metadata (e.g. flipping decision_shape). */
export const UpdateSectionActionSchema = z.object({
  type: z.literal('update_section'),
  idempotency_key: IdempotencyKeySchema,
  section_id: UuidSchema,
  title: z.string().min(1).max(200).optional(),
  description: z.string().nullable().optional(),
  metadata_patch: MetadataPatchSchema.optional(),
  vote_deadline: z.string().datetime({ offset: true }).nullable().optional(),
})

/** Re-parents an existing option under a different section -- e.g. consolidating a scattered matrix option into the new catalog section. */
export const MoveOptionActionSchema = z.object({
  type: z.literal('move_option'),
  idempotency_key: IdempotencyKeySchema,
  option_id: UuidSchema,
  /** A real section id, or `ref:<idempotency_key>` of a create_section action earlier in this same batch. */
  to_section_id: RefOrUuidSchema,
})

/**
 * A delete is only ever *requested* -- it carries the entity to delete and
 * is surfaced to the human reviewer, but the apply step must never delete
 * automatically. UI/apply logic MUST treat this action type as "needs
 * explicit manual confirmation per-item", distinct from the other action
 * types which can be bulk-approved.
 */
export const DeleteRequestActionSchema = z.object({
  type: z.literal('delete_request'),
  idempotency_key: IdempotencyKeySchema,
  entity_type: z.enum(['event', 'option', 'booking', 'expense', 'checklist_item']),
  entity_id: UuidSchema,
  reason: z.string().nullable().optional(),
})

export const ProposedActionSchema = z.discriminatedUnion('type', [
  CreateEventActionSchema,
  CreateOptionActionSchema,
  CreateBookingDraftActionSchema,
  CreateExpenseDraftActionSchema,
  UpdateEventActionSchema,
  UpdateOptionActionSchema,
  CreateSectionActionSchema,
  UpdateSectionActionSchema,
  MoveOptionActionSchema,
  DeleteRequestActionSchema,
])

export type ProposedAction = z.infer<typeof ProposedActionSchema>

/**
 * The most actions one proposal may hold. A new question and everything that points at it must travel together
 * (reorganize-plan/chunkActions.ts), so this has to cover everything one run can suggest; the column has no limit.
 */
export const MAX_PROPOSAL_ACTIONS = 60

export const ProposalSchema = z.object({
  trip_id: UuidSchema,
  source_text: z.string().nullable().optional(),
  actions: z.array(ProposedActionSchema).min(1).max(MAX_PROPOSAL_ACTIONS),
})

export type Proposal = z.infer<typeof ProposalSchema>

/** Mirrors public.ai_proposals.status check constraint. */
export const AiProposalStatusSchema = z.enum(['pending', 'approved', 'rejected', 'partially_applied'])
export type AiProposalStatus = z.infer<typeof AiProposalStatusSchema>

/**
 * Hand-written JSON Schema for Claude structured outputs: one action, one `anyOf` branch per `type` (the API
 * rejects `oneOf`). This is the WIRE shape (see fromWireAction): a text field that does not apply, or that an
 * update leaves alone, is ""; only numbers, choices and the metadata patch may be left out. The API also rejects
 * numeric and length limits and open objects, so those stay in the Zod schemas above, enforced on the answer.
 */
const TEXT = { type: 'string' } as const
const NUMBER = { type: 'number' } as const

const choice = (values: readonly string[]) => ({ type: 'string', enum: values }) as const

function closed(required: Record<string, object>, optional: Record<string, object> = {}) {
  return { type: 'object', additionalProperties: false, required: Object.keys(required), properties: { ...required, ...optional } } as const
}

/** One action: `type` and `idempotency_key` first, then `required`; `optional` last. */
function action(type: ProposedAction['type'], required: Record<string, object>, optional: Record<string, object> = {}) {
  return closed({ type: { type: 'string', const: type }, idempotency_key: TEXT, ...required }, optional)
}

const EVENT_CATEGORIES = ['flight', 'accommodation', 'transport', 'activity', 'dining', 'transfer', 'meeting_point', 'free_time', 'other'] as const
const PRICE_TYPES = ['per_person_fixed', 'total_split', 'per_person_tiered'] as const
const RATES = { per_day: NUMBER, flat: NUMBER }

/** The only option metadata the model is asked to write (an object with unlisted keys could only ever come back empty). */
const OPTION_PATCH = closed(
  { proposed_date: TEXT, proposed_start_time: TEXT },
  { pricing: closed({}, { ...RATES, variants: { type: 'array', items: closed({ label: TEXT }, RATES) } }) },
)
const SECTION_PATCH = closed({ decision_shape: choice(['vote', 'personal']) })

export const ProposedActionJsonSchema = {
  anyOf: [
    action(
      'create_event',
      { trip_id: TEXT, title: TEXT, event_date: TEXT, start_time: TEXT, end_time: TEXT, location: TEXT, description: TEXT },
      { all_day: { type: 'boolean' }, category: choice(EVENT_CATEGORIES) },
    ),
    action('create_option', { section_id: TEXT, title: TEXT, description: TEXT, currency: TEXT }, { price: NUMBER, price_type: choice(PRICE_TYPES) }),
    action(
      'create_booking_draft',
      { trip_id: TEXT, option_id: TEXT, title: TEXT, vendor: TEXT, confirmation_ref: TEXT, currency: TEXT, booking_date: TEXT, cancellation_deadline: TEXT },
      { amount: NUMBER },
    ),
    action(
      'create_expense_draft',
      { trip_id: TEXT, description: TEXT, amount: NUMBER, currency: TEXT, paid_by: TEXT, payment_date: TEXT, participant_ids: { type: 'array', items: TEXT } },
      { category: choice(['accommodation', 'transport', 'food', 'activities', 'equipment', 'other']) },
    ),
    action('update_event', { event_id: TEXT, title: TEXT, event_date: TEXT, start_time: TEXT, end_time: TEXT, location: TEXT, description: TEXT }),
    action('update_option', { option_id: TEXT, title: TEXT, description: TEXT, currency: TEXT }, { price: NUMBER, metadata_patch: OPTION_PATCH }),
    action(
      'create_section',
      {
        trip_id: TEXT,
        title: TEXT,
        section_type: choice(['accommodation', 'flights', 'transport', 'equipment', 'insurance', 'activities', 'lessons']),
        decision_shape: choice(['vote', 'personal']),
        vote_deadline: TEXT,
      },
      { voting_method: choice(['single', 'approval', 'ranked']) },
    ),
    action('update_section', { section_id: TEXT, title: TEXT, description: TEXT, vote_deadline: TEXT }, { metadata_patch: SECTION_PATCH }),
    action('move_option', { option_id: TEXT, to_section_id: TEXT }),
    action('delete_request', { entity_type: choice(['event', 'option', 'booking', 'expense', 'checklist_item']), entity_id: TEXT, reason: TEXT }),
  ],
} as const

/** What reorganize-plan asks the model for: the actions only (trip_id and source_text are the server's). */
export const ReorganizeActionsJsonSchema = {
  name: 'ReorganizePlanActions',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['actions'],
    properties: { actions: { type: 'array', items: ProposedActionJsonSchema } },
  },
} as const

/** Removes "", empty lists and objects left empty by that, all the way down. */
function compact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compact)
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [k, raw] of Object.entries(value)) {
    const v = compact(raw)
    if (typeof v === 'string' && v.trim() === '') continue
    if (Array.isArray(v) && v.length === 0) continue
    if (isRecord(v) && Object.keys(v).length === 0) continue
    out[k] = v
  }
  return out
}

/** One action of the model's JSON (wire shape) as the input of ProposedActionSchema. Validates nothing itself. */
export function fromWireAction(raw: unknown): unknown {
  return compact(raw)
}
