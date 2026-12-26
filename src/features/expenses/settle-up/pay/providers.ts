/**
 * What each way of paying opens or copies. See docs/PAYMENT_LINKS.md for where each format comes from and which are confirmed by the provider's own pages.
 *
 * Rules: a link is BUILT here from a validated handle (only Wise and PayMe links are saved whole, and only from their own hosts over https); an amount goes into a
 * link only where the provider documents the format (`amountInLink`); a method is offered only in a currency it takes; nothing is ever converted or rounded.
 */
import type { MayRecord } from '../../../../lib/money/payGate'
import { getCurrencyExponent } from '../../../../lib/money/currencyExponent'
import { formatSortCode, parseHandles, type PaymentHandles } from './handles'

export type ProviderId = 'monzo' | 'paypal' | 'revolut' | 'wise' | 'fps' | 'payme' | 'uk_bank'

/** PayPal's supported currencies, without the three it keeps to accounts in their own country (BRL, CNY, MYR). */
const PAYPAL = ['AUD', 'CAD', 'CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'ILS', 'JPY', 'MXN', 'NOK', 'NZD', 'PHP', 'PLN', 'SEK', 'SGD', 'THB', 'TWD', 'USD']
/** Currencies PayPal takes in whole units only. */
const PAYPAL_WHOLE = ['HUF', 'JPY', 'TWD']
/** A cautious list of widely held currencies (not confirmed from a first-party page). */
const MULTI = ['AUD', 'CAD', 'CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'JPY', 'NOK', 'NZD', 'PLN', 'SEK', 'SGD', 'USD']

interface Provider {
  name: string
  currencies: readonly string[]
  /** True only where the provider's own pages document the amount in the link. */
  amountInLink: boolean
}

export const PROVIDERS: Record<ProviderId, Provider> = {
  monzo: { name: 'Monzo', currencies: ['GBP'], amountInLink: false },
  paypal: { name: 'PayPal', currencies: PAYPAL, amountInLink: true },
  revolut: { name: 'Revolut', currencies: MULTI, amountInLink: false },
  wise: { name: 'Wise', currencies: MULTI, amountInLink: false },
  payme: { name: 'PayMe', currencies: ['HKD'], amountInLink: false },
  fps: { name: 'FPS', currencies: ['HKD'], amountInLink: false },
  uk_bank: { name: 'Bank transfer', currencies: ['GBP'], amountInLink: false }, // copy-ok: the name of a way to pay
}

/** The exact amount as a plain number with the currency's own decimals: 5200 GBP to "52.00", 5200 JPY to "5200". No floating point. */
export function amountText(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new Error('amountText: a positive whole number of minor units is needed')
  const exp = getCurrencyExponent(currency)
  if (exp === 0) return String(minor)
  const digits = String(minor).padStart(exp + 1, '0')
  return `${digits.slice(0, -exp)}.${digits.slice(-exp)}`
}

/** A short reference a UK bank accepts (18 characters, plain letters, numbers and spaces): the payer's first name, then the trip's name. */
export function paymentReference(tripName: string, payerName = ''): string {
  const clean = `${payerName.trim().split(/\s+/)[0]} ${tripName}`
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18)
    .trim()
  return clean || 'Trip'
}

function paypalAmount(minor: number, currency: string): string | null {
  const text = amountText(minor, currency)
  if (!PAYPAL_WHOLE.includes(currency)) return text
  const [whole, fraction = ''] = text.split('.')
  return /^0*$/.test(fraction) ? whole : null // never round a payment
}

export interface PayOption {
  id: ProviderId
  name: string
  /** 'link' opens the provider; 'copy' only copies details. */
  kind: 'link' | 'copy'
  url?: string
  /** The link carries the amount and currency. When false the payer types the amount themselves. */
  amountInLink: boolean
  /** What the payer can read to check who they are paying. */
  details: string[]
  /** What "Copy" puts on the clipboard (copy methods only). */
  copyText?: string
}

function savedOptions(raw: PaymentHandles, amountMinor: number, currency: string, reference: string): PayOption[] {
  const h = parseHandles(raw)
  const out: PayOption[] = []
  const takes = (id: ProviderId) => PROVIDERS[id].currencies.includes(currency)
  const link = (id: ProviderId, url: string, details: string[], amountInLink = false) => out.push({ id, name: PROVIDERS[id].name, kind: 'link', url, amountInLink, details })
  const copy = (id: ProviderId, details: string[], copyText: string) => out.push({ id, name: PROVIDERS[id].name, kind: 'copy', amountInLink: false, details, copyText })

  if (h.monzo && takes('monzo')) link('monzo', `https://monzo.me/${encodeURIComponent(h.monzo)}`, [`monzo.me/${h.monzo}`])
  if (h.paypal && takes('paypal')) {
    const amount = paypalAmount(amountMinor, currency)
    const base = `https://paypal.me/${encodeURIComponent(h.paypal)}`
    link('paypal', amount ? `${base}/${amount}${currency}` : base, [`paypal.me/${h.paypal}`], !!amount)
  }
  if (h.revolut && takes('revolut')) link('revolut', `https://revolut.me/${encodeURIComponent(h.revolut)}`, [`@${h.revolut}`])
  if (h.wise && takes('wise')) {
    if (h.wise.startsWith('https://')) link('wise', h.wise, [h.wise.replace('https://', '')])
    else copy('wise', [h.wise], h.wise)
  }
  if (h.payme_link && takes('payme')) link('payme', h.payme_link, [h.payme_link.replace('https://', '')])
  if (h.fps_id && takes('fps')) copy('fps', h.fps_name ? [h.fps_id, h.fps_name] : [h.fps_id], h.fps_id)
  if (h.uk_sort_code && h.uk_account_number && takes('uk_bank')) {
    const details = [...(h.uk_account_name ? [h.uk_account_name] : []), `Sort code ${formatSortCode(h.uk_sort_code)}`, `Account number ${h.uk_account_number}`]
    copy('uk_bank', details, [...details, `Amount ${currency} ${amountText(amountMinor, currency)}`, `Reference ${reference}`].join('\n'))
  }
  return out
}

/**
 * The ways to pay an amount. A link that opens a payment needs the gate's answer (`payGate`: yes, or nothing owed and the person typed the amount);
 * with none, only what can be copied is given.
 */
export function payOptions(may: MayRecord | null, raw: PaymentHandles, amountMinor: number, currency: string, reference: string): PayOption[] {
  const all = savedOptions(raw, amountMinor, currency, reference)
  return may ? all : all.filter((o) => o.kind === 'copy')
}

/** Saved methods that this currency rules out, so the payer is told why there is no button. */
export function unusableProviders(raw: PaymentHandles, currency: string): string[] {
  const h = parseHandles(raw)
  const saved: [ProviderId, unknown][] = [['monzo', h.monzo], ['paypal', h.paypal], ['revolut', h.revolut], ['wise', h.wise], ['payme', h.payme_link], ['fps', h.fps_id], ['uk_bank', h.uk_sort_code]]
  return saved.filter(([id, v]) => v && !PROVIDERS[id].currencies.includes(currency)).map(([id]) => PROVIDERS[id].name)
}
