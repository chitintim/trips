import { ICONS, type IconName } from './icons'

export interface IconProps {
  name: IconName
  /** 24 (default) in rows, bars and buttons; 20 beside 14px text. No other sizes. */
  size?: 24 | 20
  /** Only when no words beside it say the same. Without it the icon is hidden from screen readers. */
  label?: string
  className?: string
}

export function Icon({ name, size = 24, label, className = '' }: IconProps) {
  const Drawing = ICONS[name]
  return <Drawing size={size} strokeWidth={1.75} className={`shrink-0 ${className}`.trim()} aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} />
}
