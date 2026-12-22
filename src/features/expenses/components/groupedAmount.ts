import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'

/** Digits with an optional decimal point, grouped or not: text that already says what it means. */
const PLAIN = /^(\d+|\d{1,3}(,\d{3})+)(\.\d*)?$/

/** Does the box already show the number it will be read as? ("1.234" in yen is read as 1234, "12,50" as 12.50: those do not.) */
export function saysItself(text: string, currency: string): boolean {
  const parsed = parseMoneyInput(text, currency)
  return parsed.ok && PLAIN.test(text.trim()) && Number(text.replace(/,/g, '')) === parsed.value
}

/** Thousands separators for a box that has been left; anything that is not plain digits is left as it was typed. */
export function groupedAmount(text: string, currency: string): string {
  if (!saysItself(text, currency)) return text
  const [whole, ...rest] = text.trim().replace(/,/g, '').split('.')
  return [whole.replace(/\B(?=(\d{3})+$)/g, ','), ...rest].join('.')
}
