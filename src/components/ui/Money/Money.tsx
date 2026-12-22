import { formatMoneyMinor } from '../../../lib/money/format'

export interface MoneyProps {
  /** Integer minor units. A minus sign is printed for negatives: pass the absolute value when words say who owes. */
  minor: number
  currency: string
  /** An estimate or a conversion: prints "≈" first. */
  approx?: boolean
  /** The amount as it was paid, when that was another currency: printed first ("¥18,400 ≈ £92.00"). */
  original?: { minor: number; currency: string }
  /** title: the one figure a screen is about. Otherwise it takes the size of the text around it. */
  size?: 'title' | 'inherit'
  /** Only money coming to the person is green. Money owed is plain text. */
  tone?: 'plain' | 'incoming'
  className?: string
}

export function Money({ minor, currency, approx = false, original, size = 'inherit', tone = 'plain', className = '' }: MoneyProps) {
  const main = formatMoneyMinor(minor, currency)
  const text = original ? `${formatMoneyMinor(original.minor, original.currency)} ≈ ${main}` : approx ? `≈${main}` : main
  return <span className={`whitespace-nowrap tabular-nums ${size === 'title' ? 'text-title' : ''} ${tone === 'incoming' ? 'text-[var(--text-success)]' : ''} ${className}`.replace(/\s+/g, ' ').trim()}>{text}</span>
}
