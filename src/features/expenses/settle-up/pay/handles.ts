/**
 * "How you'd like to be paid": the structured, validated handles a person saves (table payment_handles, migration 20261223130000).
 *
 * The handles are typed by one person, shown to other people and turned into links, so every field has a strict allow-list. The same rules run twice more:
 * the database function payment_handles_valid (handleCases.json is checked against both), and parseHandles here, which drops anything that does not pass
 * before a link is ever built from it.
 */
export const HANDLE_KEYS = ['monzo', 'paypal', 'revolut', 'wise', 'fps_id', 'fps_name', 'payme_link', 'uk_account_name', 'uk_sort_code', 'uk_account_number'] as const
export type HandleKey = (typeof HANDLE_KEYS)[number]
export type PaymentHandles = Partial<Record<HandleKey, string>>

const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}$/
const WISE_LINK = /^https:\/\/wise\.com\/pay\/[A-Za-z0-9_-]{1,100}(?:\/[A-Za-z0-9_-]{1,100}){0,3}$/
const PAYME_LINK = /^https:\/\/(?:qr\.)?payme\.hsbc\.com\.hk\/[A-Za-z0-9_-]{1,100}(?:\/[A-Za-z0-9_-]{1,100}){0,3}$/
// Control characters, angle brackets and the invisible characters that can reorder or hide text.
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f<>\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/

const name = (v: string) => v.length <= 60 && v.trim() === v && !UNSAFE_TEXT.test(v)

const VALID: Record<HandleKey, (v: string) => boolean> = {
  monzo: (v) => /^[A-Za-z0-9]{1,30}$/.test(v),
  paypal: (v) => /^[A-Za-z0-9]{1,20}$/.test(v),
  revolut: (v) => /^[a-z0-9]{3,16}$/.test(v),
  wise: (v) => v.length <= 254 && (EMAIL.test(v) || WISE_LINK.test(v)),
  fps_id: (v) => v.length <= 254 && (/^(?:\d{7,15}|\+\d{8,15})$/.test(v) || EMAIL.test(v)),
  fps_name: name,
  payme_link: (v) => PAYME_LINK.test(v),
  uk_account_name: name,
  uk_sort_code: (v) => /^\d{6}$/.test(v),
  uk_account_number: (v) => /^\d{6,8}$/.test(v),
}

export function isValidHandle(key: HandleKey, value: string): boolean {
  return value.length > 0 && VALID[key](value)
}

/** What the form shows under a field that does not pass. */
export const HANDLE_ERRORS: Record<HandleKey, string> = {
  monzo: 'Letters and numbers only: the part after monzo.me/',
  paypal: 'Letters and numbers only, up to 20: the part after paypal.me/',
  revolut: 'Your Revtag: 3 to 16 letters and numbers',
  wise: 'Your Wise email, or a link that starts https://wise.com/pay/',
  fps_id: 'Your FPS ID, phone number or email',
  fps_name: 'Up to 60 characters, without < or >',
  payme_link: 'A link that starts https://payme.hsbc.com.hk/ or https://qr.payme.hsbc.com.hk/',
  uk_account_name: 'Up to 60 characters, without < or >',
  uk_sort_code: '6 digits, for example 12-34-56',
  uk_account_number: '6 to 8 digits',
}

/** Tidy what a person typed into the stored form ("@Sam" or "monzo.me/sam" to "sam", "12-34-56" to "123456"). It never makes an invalid value valid by dropping characters that matter. */
export function normaliseHandle(key: HandleKey, raw: string): string {
  const v = raw.trim()
  switch (key) {
    case 'monzo':
      return v.replace(/^(?:https:\/\/)?monzo\.me\//i, '').replace(/\/$/, '')
    case 'paypal':
      return v.replace(/^(?:https:\/\/)?(?:www\.)?paypal\.me\//i, '').replace(/\/$/, '')
    case 'revolut':
      return v.replace(/^(?:https:\/\/)?revolut\.me\//i, '').replace(/^@/, '').replace(/\/$/, '').toLowerCase()
    case 'fps_id':
      return v.includes('@') ? v : v.replace(/[\s-]/g, '')
    case 'uk_sort_code':
    case 'uk_account_number':
      return v.replace(/[\s-]/g, '')
    default:
      return v
  }
}

export interface HandleCheck {
  handles: PaymentHandles
  errors: Partial<Record<HandleKey, string>>
}

/** The form's check: normalises every field, leaves out the empty ones and says what is wrong with the rest. */
export function checkHandleForm(form: PaymentHandles): HandleCheck {
  const handles: PaymentHandles = {}
  const errors: HandleCheck['errors'] = {}
  for (const key of HANDLE_KEYS) {
    const value = normaliseHandle(key, form[key] ?? '')
    if (!value) continue
    if (isValidHandle(key, value)) handles[key] = value
    else errors[key] = HANDLE_ERRORS[key]
  }
  if (!errors.uk_sort_code && !errors.uk_account_number && !handles.uk_sort_code !== !handles.uk_account_number) {
    errors[handles.uk_sort_code ? 'uk_account_number' : 'uk_sort_code'] = 'A bank account needs both the sort code and the account number'
  }
  return { handles, errors }
}

/** What came back from the database, keeping only the fields that pass (nothing else is ever shown or linked). */
export function parseHandles(raw: unknown): PaymentHandles {
  const out: PaymentHandles = {}
  if (!raw || typeof raw !== 'object') return out
  for (const key of HANDLE_KEYS) {
    const v = (raw as Record<string, unknown>)[key]
    if (typeof v === 'string' && isValidHandle(key, v)) out[key] = v
  }
  return out
}

export const formatSortCode = (v: string) => `${v.slice(0, 2)}-${v.slice(2, 4)}-${v.slice(4, 6)}`
