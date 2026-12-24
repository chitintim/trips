import { tripHueStyle } from '../../../lib/tripColour'

export interface DateTileProps {
  /** Decides the colour: the trip's id (or an invitation's `accent_seed`). */
  seed: string
  /** 'YYYY-MM-DD'. The trip's first day; on the trip, today on the trip's calendar. */
  date: string
  className?: string
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The one place a trip's own colour appears. Decoration: the dates are always written out beside it, so it is sized in px and does not grow. */
export function DateTile({ seed, date, className = '' }: DateTileProps) {
  const [, month, day] = date.split('-')
  return (
    <span
      aria-hidden="true"
      data-trip-hue=""
      style={tripHueStyle(seed)}
      className={`flex h-[52px] w-[48px] shrink-0 flex-col items-center justify-center rounded-control bg-[var(--trip)] text-[var(--on-trip)] ${className}`.trim()}
    >
      <span className="text-[length:min(1.25rem,20px)] font-semibold leading-[24px]">{Number(day)}</span>
      <span className="text-[length:min(0.75rem,12px)] font-semibold leading-[16px]">{MONTHS[Number(month) - 1]}</span>
    </span>
  )
}
