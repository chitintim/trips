/**
 * IngestResult: structured-output schema for the `ingest` edge function
 * (plan §9) -- the single "paste/photo anything" entry point. Classifies
 * arbitrary pasted text/URL/image into one of booking | option | event |
 * receipt and returns a per-type structured draft for user confirmation.
 */
import { z } from 'npm:zod@3'
import { CurrencyCodeSchema, DateOnlySchema, blanksToNull, isRecord } from './common.ts'
import { ReceiptParseResultSchema, ReceiptParseResultJsonSchema, fromWireReceipt } from './receiptParseResult.ts'

export const IngestClassificationSchema = z.enum(['booking', 'option', 'event', 'receipt'])

export const BookingDraftSchema = z.object({
  title: z.string(),
  vendor: z.string().nullable().optional(),
  confirmation_ref: z.string().nullable().optional(),
  amount: z.number().nullable().optional(),
  currency: CurrencyCodeSchema.nullable().optional(),
  booking_date: DateOnlySchema.nullable().optional(),
  cancellation_deadline: z.string().datetime({ offset: true }).nullable().optional(),
  refundable: z.boolean().nullable().optional(),
  place_name: z.string().nullable().optional(),
  place_url: z.string().url().nullable().optional(),
  notes: z.string().nullable().optional(),
})

export const OptionDraftSchema = z.object({
  title: z.string(),
  description: z.string().nullable().optional(),
  price: z.number().nullable().optional(),
  currency: CurrencyCodeSchema.nullable().optional(),
  price_type: z.enum(['per_person_fixed', 'total_split', 'per_person_tiered']).nullable().optional(),
  place_name: z.string().nullable().optional(),
  place_url: z.string().url().nullable().optional(),
  image_url: z.string().url().nullable().optional(),
})

export const EventDraftSchema = z.object({
  title: z.string(),
  description: z.string().nullable().optional(),
  category: z
    .enum(['flight', 'accommodation', 'transport', 'activity', 'dining', 'transfer', 'meeting_point', 'free_time', 'other'])
    .nullable()
    .optional(),
  event_date: DateOnlySchema,
  start_time: z.string().nullable().optional(),
  end_time: z.string().nullable().optional(),
  all_day: z.boolean().nullable().optional(),
  place_name: z.string().nullable().optional(),
  place_url: z.string().url().nullable().optional(),
})

export const IngestResultSchema = z.discriminatedUnion('classification', [
  z.object({ classification: z.literal('booking'), booking: BookingDraftSchema }),
  z.object({ classification: z.literal('option'), option: OptionDraftSchema }),
  z.object({ classification: z.literal('event'), event: EventDraftSchema }),
  z.object({ classification: z.literal('receipt'), receipt: ReceiptParseResultSchema }),
])

export type IngestClassification = z.infer<typeof IngestClassificationSchema>
export type BookingDraft = z.infer<typeof BookingDraftSchema>
export type OptionDraft = z.infer<typeof OptionDraftSchema>
export type EventDraft = z.infer<typeof EventDraftSchema>
export type IngestResult = z.infer<typeof IngestResultSchema>

/**
 * Hand-written JSON Schema for Claude structured outputs (the WIRE shape; see fromWireIngest). The API rejects
 * `oneOf` and a root union, so the four kinds are an `anyOf` under one `result` property. Text the model cannot
 * see is ""; only numbers, booleans, choices and the service charge may be left out.
 */
const TEXT = { type: 'string' } as const
const NUMBER = { type: 'number' } as const
const BOOLEAN = { type: 'boolean' } as const
const CURRENCY = { type: 'string', pattern: '^([A-Z]{3})?$' } as const

function draft(kind: IngestClassification, body: object) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['classification', kind],
    properties: { classification: { type: 'string', const: kind }, [kind]: body },
  } as const
}

function closed(required: Record<string, object>, optional: Record<string, object>) {
  return { type: 'object', additionalProperties: false, required: Object.keys(required), properties: { ...required, ...optional } } as const
}

export const IngestResultJsonSchema = {
  name: 'IngestResult',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['result'],
    properties: {
      result: {
        anyOf: [
          draft(
            'booking',
            closed(
              {
                title: TEXT,
                vendor: TEXT,
                confirmation_ref: TEXT,
                currency: CURRENCY,
                booking_date: { type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$' },
                cancellation_deadline: TEXT,
                place_name: TEXT,
                place_url: TEXT,
                notes: TEXT,
              },
              { amount: NUMBER, refundable: BOOLEAN },
            ),
          ),
          draft(
            'option',
            closed(
              { title: TEXT, description: TEXT, currency: CURRENCY, place_name: TEXT, place_url: TEXT, image_url: TEXT },
              { price: NUMBER, price_type: { type: 'string', enum: ['per_person_fixed', 'total_split', 'per_person_tiered'] } },
            ),
          ),
          draft(
            'event',
            closed(
              {
                title: TEXT,
                description: TEXT,
                event_date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
                start_time: TEXT,
                end_time: TEXT,
                place_name: TEXT,
                place_url: TEXT,
              },
              {
                category: {
                  type: 'string',
                  enum: ['flight', 'accommodation', 'transport', 'activity', 'dining', 'transfer', 'meeting_point', 'free_time', 'other'],
                },
                all_day: BOOLEAN,
              },
            ),
          ),
          draft('receipt', ReceiptParseResultJsonSchema.schema),
        ],
      },
    },
  },
} as const

/** The model's JSON (wire shape) as the input of IngestResultSchema. Validates nothing itself. */
export function fromWireIngest(raw: unknown): unknown {
  const result = isRecord(raw) ? raw.result : undefined
  if (!isRecord(result)) return result
  const out = { ...result }
  if (out.classification === 'booking') {
    out.booking = blanksToNull(out.booking, ['vendor', 'confirmation_ref', 'currency', 'booking_date', 'cancellation_deadline', 'place_name', 'place_url', 'notes'])
  }
  if (out.classification === 'option') out.option = blanksToNull(out.option, ['description', 'currency', 'place_name', 'place_url', 'image_url'])
  if (out.classification === 'event') out.event = blanksToNull(out.event, ['description', 'start_time', 'end_time', 'place_name', 'place_url'])
  if (out.classification === 'receipt') out.receipt = fromWireReceipt(out.receipt)
  return out
}
