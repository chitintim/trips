/**
 * Pluggable EmailSender adapter (plan §14 "Email channel"). Brevo REST if
 * the BREVO_API_KEY secret is set (free tier, 300/day, verified single
 * sender); otherwise a null sender -- auto-chase then degrades gracefully by
 * logging notifications with channel='skipped' and surfacing WhatsApp-ready
 * drafts to the blockers board instead.
 */

import { BRAND_NAME } from './emailTemplate.ts'

export interface EmailMessage {
  toEmail: string
  toName?: string
  subject: string
  /** Plain-text body. */
  text: string
  /** Optional HTML body; falls back to text wrapped in <pre> if absent. */
  html?: string
  /** Resend Idempotency-Key (at most 256 characters). Brevo ignores it. */
  idempotencyKey?: string
  /** When set: List-Unsubscribe: <url> and List-Unsubscribe-Post: List-Unsubscribe=One-Click. */
  unsubscribeUrl?: string
}

/**
 * A send that did not go out. The message is generic on purpose: it never holds an address, a header value or the provider's body
 * (those can contain the recipient's address). `status` is the HTTP status when there was one.
 */
export class EmailSendError extends Error {
  readonly provider: string
  readonly status: number | null
  readonly retryable: boolean
  constructor(provider: string, status: number | null, retryable: boolean, message?: string) {
    super(message ?? (status === null ? `${provider} could not be reached` : `${provider} refused the message (${status})`))
    this.name = 'EmailSendError'
    this.provider = provider
    this.status = status
    this.retryable = retryable
  }
}

/** Provider acknowledgement returned by send() -- proves the API accepted the message. */
export interface EmailSendReceipt {
  provider: string
  /** Provider-assigned message id, when the API returns one. */
  providerMessageId: string | null
}

export interface EmailSender {
  /** Human-readable channel name recorded in notifications.channel. */
  readonly channel: string
  readonly available: boolean
  send(message: EmailMessage): Promise<EmailSendReceipt>
}

/**
 * Sender display name is a PRODUCT decision, enforced here in code: every
 * outgoing email shows BRAND_NAME ("Tim's Trip Planner") regardless of what
 * the RESEND_FROM / BREVO_SENDER_NAME secrets say -- a stale secret set
 * before the branding landed was silently overriding the name (verified in
 * the inbox on 2026-07-19: delivered From carried no "Tim's Trip Planner").
 * Env secrets still control the ADDRESS (it must stay domain-verified with
 * the provider); only the display name is pinned.
 *
 * Accepts a raw env value of either `Some Name <addr@host>` or `addr@host`,
 * extracts the address, and re-wraps it with the brand name.
 */
export function brandedFrom(envValue: string | undefined, fallbackAddress: string): { name: string; address: string; from: string } {
  let address = fallbackAddress
  if (envValue) {
    const bracketed = envValue.match(/<([^<>\s]+@[^<>\s]+)>/)
    if (bracketed) {
      address = bracketed[1]
    } else if (/^[^<>\s]+@[^<>\s]+$/.test(envValue.trim())) {
      address = envValue.trim()
    }
    // Anything unparseable falls back to the known-verified default address.
  }
  return { name: BRAND_NAME, address, from: `${BRAND_NAME} <${address}>` }
}

// deno-lint-ignore no-control-regex
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g
const MAX_TRIES = 3
const MAX_WAIT_MS = 10_000
/** One request to the provider; without a limit a hung connection would stall the whole reminder run. */
const SEND_TIMEOUT_MS = 15_000

/** A subject on one line: line breaks and control characters removed (header injection). */
export function oneLineSubject(s: string): string {
  return s.replace(CONTROL_CHARS, ' ').replace(/\s{2,}/g, ' ').trim()
}

/** True when the address is safe to put in a header: one plain address, no spaces, commas, angle brackets, quotes or control characters. */
export function isSafeAddress(addr: string): boolean {
  return addr.length <= 254 && /^[^\s,<>";()\\[\]]+@[^\s,<>";()\\[\]@]+$/.test(addr)
}

/** `"Name" <addr>`: the name quoted, backslash and quote escaped, control characters dropped. Without a usable name: just the address. */
export function formatRecipient(email: string, name?: string): string {
  const clean = (name ?? '').replace(CONTROL_CHARS, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim()
  return clean ? `"${clean}" <${email}>` : email
}

function fallbackHtml(text: string): string {
  return `<pre style="font-family:sans-serif;white-space:pre-wrap">${escapeHtml(text)}</pre>`
}

function retryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 409 || status === 425 || status === 429
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function waitMs(res: Response): number {
  const raw = Number(res.headers.get('retry-after'))
  const secs = Number.isFinite(raw) && raw > 0 ? raw : 1
  return Math.min(secs * 1000, MAX_WAIT_MS)
}

/** POST with a wait-and-retry on 429 (at most MAX_TRIES requests). Network errors and other statuses are returned/thrown at once. */
async function postWithBackoff(
  provider: string,
  doFetch: () => Promise<Response>,
  sleep: (ms: number) => Promise<void>,
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await doFetch()
    } catch {
      throw new EmailSendError(provider, null, true)
    }
    if (res.status === 429 && attempt < MAX_TRIES) {
      await res.body?.cancel().catch(() => {})
      await sleep(waitMs(res))
      continue
    }
    return res
  }
}

async function failFrom(provider: string, res: Response): Promise<never> {
  await res.body?.cancel().catch(() => {}) // never read or keep the body: it can contain the address
  throw new EmailSendError(provider, res.status, retryableStatus(res.status))
}

class BrevoEmailSender implements EmailSender {
  readonly channel = 'email'
  readonly available = true
  #apiKey: string
  #senderEmail: string
  #senderName: string

  constructor(apiKey: string) {
    this.#apiKey = apiKey
    // Address from env (must match the Brevo-verified sender); name pinned
    // to the brand -- see brandedFrom() for why the env name is ignored.
    const branded = brandedFrom(Deno.env.get('BREVO_SENDER_EMAIL'), 'tim.chiutin.lam@gmail.com')
    this.#senderEmail = branded.address
    this.#senderName = branded.name
  }

  async send(message: EmailMessage): Promise<EmailSendReceipt> {
    if (!isSafeAddress(message.toEmail)) throw new EmailSendError('Brevo', null, false, 'The recipient address is not valid')
    const name = (message.toName ?? '').replace(CONTROL_CHARS, '').trim()
    const response = await postWithBackoff('Brevo', () => fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      headers: {
        'api-key': this.#apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: this.#senderEmail, name: this.#senderName },
        to: [{ email: message.toEmail, ...(name ? { name } : {}) }],
        subject: oneLineSubject(message.subject),
        textContent: message.text,
        htmlContent: message.html ?? fallbackHtml(message.text),
        ...(message.unsubscribeUrl
          ? { headers: { 'List-Unsubscribe': `<${message.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
          : {}),
      }),
    }), defaultSleep)
    if (!response.ok) return await failFrom('Brevo', response)
    const body = (await response.json().catch(() => ({}))) as { messageId?: string }
    return { provider: 'brevo', providerMessageId: body.messageId ?? null }
  }
}

/** The Resend sender. Exported so tests can pass a fake fetch and sleep; production code uses getEmailSender(). */
export function createResendSender(opts: {
  apiKey: string
  from?: string
  fetchFn?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}): EmailSender {
  const from = opts.from ?? brandedFrom(undefined, 'trips@mail.fontem.ai').from
  const doFetch = opts.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const sleep = opts.sleep ?? defaultSleep
  return {
    channel: 'email',
    available: true,
    async send(message: EmailMessage): Promise<EmailSendReceipt> {
      if (!isSafeAddress(message.toEmail)) throw new EmailSendError('Resend', null, false, 'The recipient address is not valid')
      const headers: Record<string, string> = {
        Authorization: `Bearer ${opts.apiKey}`,
        'content-type': 'application/json',
      }
      if (message.idempotencyKey) headers['Idempotency-Key'] = message.idempotencyKey.replace(CONTROL_CHARS, '').slice(0, 256)
      const body = JSON.stringify({
        from,
        to: [formatRecipient(message.toEmail, message.toName)],
        subject: oneLineSubject(message.subject),
        text: message.text,
        html: message.html ?? fallbackHtml(message.text),
        ...(message.unsubscribeUrl
          ? { headers: { 'List-Unsubscribe': `<${message.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
          : {}),
      })
      const response = await postWithBackoff('Resend', () => doFetch('https://api.resend.com/emails', { method: 'POST', headers, body, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) }), sleep)
      if (!response.ok) return await failFrom('Resend', response)
      const json = (await response.json().catch(() => ({}))) as { id?: string }
      return { provider: 'resend', providerMessageId: json.id ?? null }
    },
  }
}

class NullEmailSender implements EmailSender {
  readonly channel = 'skipped'
  readonly available = false
  send(_message: EmailMessage): Promise<EmailSendReceipt> {
    return Promise.resolve({ provider: 'none', providerMessageId: null })
  }
}

export function getEmailSender(): EmailSender {
  // Resend preferred (Tim's verified mail.fontem.ai domain), Brevo kept as a
  // secondary option, else the null sender (auto-chase degrades to drafts).
  const resendKey = Deno.env.get('RESEND_API_KEY')
  if (resendKey) return createResendSender({ apiKey: resendKey, from: brandedFrom(Deno.env.get('RESEND_FROM'), 'trips@mail.fontem.ai').from })
  const brevoKey = Deno.env.get('BREVO_API_KEY')
  return brevoKey ? new BrevoEmailSender(brevoKey) : new NullEmailSender()
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
