import { useState } from 'react'
import { Icon, Row } from '../../../components/ui'
import { formatTime } from '../../timeline/lib/categoryConfig'
import { RowTime } from './RowTime'
import { kindWord } from '../lib/planRow'
import {
  formatTravelNameSummary,
  travelMemberDisplayName,
  travelMemberFirstName,
  type TravelGroup,
  type TravelUserLike,
} from '../lib/travelGrouping'
import type { PlanItem } from '../lib/planItems'

export interface ConsolidatedTravelRowProps {
  group: TravelGroup<PlanItem>
  /** user_id -> users row, for traveller names (falls back to the event title's "X arrives" shape). */
  usersById: Map<string, TravelUserLike>
  /** Opens the tapped person's own plan item, so what they may see and change is the same as for a single row. */
  onOpenMember: (item: PlanItem) => void
  /** Before and after the trip, the row carries its own date. */
  date?: string | null
}

/**
 * Several people on the same flight, or landing at the same minute (travelGrouping.ts), as one row. A tap opens the list under it, each person
 * with their own time, and each opens their own item. Drawing only: every person keeps their own row in the database.
 */
export function ConsolidatedTravelRow({ group, usersById, onOpenMember, date = null }: ConsolidatedTravelRowProps) {
  const [expanded, setExpanded] = useState(false)

  const verb = group.direction === 'arrival' ? 'arrive' : 'depart'
  const names = formatTravelNameSummary(group.members.map((m) => travelMemberFirstName(m, usersById)))
  const kinds = new Set(group.members.map((m) => m.item.category))
  const kind = kinds.size === 1 ? kindWord([...kinds][0]) : null
  const icon = group.direction === 'arrival' ? 'arrive' : 'depart'
  const detail = [...(kind ? [kind] : []), `${group.members.length} people`, ...group.flightRefs, ...group.airportCodes].join(' · ')

  return (
    <div className="border-t border-[var(--border-subtle)] first:border-t-0">
      <Row
        leading={<RowTime date={date} time={group.startTime ? formatTime(group.startTime) : null} icon={icon} />}
        title={`${names} ${verb}`}
        meta={detail}
        trailing={<Icon name={expanded ? 'up' : 'down'} size={20} className="text-[var(--text-muted)]" />}
        chevron={false}
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      />
      {expanded && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-sunken)]">
          {group.members.map((member) => (
            <Row
              key={member.item.id}
              leading={<RowTime time={!member.item.allDay && member.item.startTime ? formatTime(member.item.startTime) : null} icon={icon} />}
              title={travelMemberDisplayName(member, usersById)}
              meta={[kindWord(member.item.category), member.flightRef, member.airportCode].filter(Boolean).join(' · ') || undefined}
              aria-haspopup="dialog"
              onClick={() => onOpenMember(member.item)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
