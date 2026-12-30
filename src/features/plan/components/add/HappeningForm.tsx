import { Button, Chip, Icon, Input, SegmentedControl, Select, TextArea, CheckRow } from '../../../../components/ui'
import { PlaceChip } from '../../../places'
import { MoneyField } from '../../../expenses/components/MoneyField'
import { MoneyQuestion } from '../../../expenses/components/MoneyQuestion'
import { FREQUENT_CURRENCIES } from '../../../../lib/money'
import type { Tables } from '../../../../types/database.types'
import { dateNote } from '../../../../lib/tripWindow'
import type { HappeningValues } from '../../lib/addFlow'
import { MoreOptions } from './MoreOptions'
import { TitleField } from './TitleField'

export interface Attendee {
  id: string
  name: string
}

interface HappeningFormProps {
  values: HappeningValues
  onChange: (patch: Partial<HappeningValues>) => void
  pickedPlace: Tables<'places'> | null
  onPickPlace: () => void
  onClearPlace: () => void
  attendees: Attendee[]
  onPullLink: (url: string) => void
  /** Trip dates, for the quiet "N days before the trip starts" note under the day. */
  tripStart: string
  tripEnd: string
  /**
   * A member adding a plan for themselves (saved through `save_my_plan_item`): no attendees, no cost,
   * and a line saying it is just for them.
   */
  justMe?: boolean
  /** The viewer's id: organisers get a "Just me" attendee chip that sets `[selfId]`. */
  selfId?: string
}

/** Minimum: what + day. Everything else is under More options. */
export function HappeningForm({ values, onChange, pickedPlace, onPickPlace, onClearPlace, attendees, onPullLink, tripStart, tripEnd, justMe = false, selfId }: HappeningFormProps) {
  const toggleAttendee = (id: string) =>
    onChange({ attendeeIds: values.attendeeIds.includes(id) ? values.attendeeIds.filter((a) => a !== id) : [...values.attendeeIds, id] })
  const note = values.day && tripStart ? dateNote(values.day, tripStart, tripEnd) : null
  const onlyMe = !!selfId && values.attendeeIds.length === 1 && values.attendeeIds[0] === selfId
  return (
    <div className="space-y-4">
      <TitleField id="add-what" label="What" value={values.title} onChange={(title) => onChange({ title })} placeholder="e.g. Dinner at Kumo" onPullLink={onPullLink} autoFocus />
      <Input id="add-day" label="Day" type="date" value={values.day} onChange={(e) => onChange({ day: e.target.value })} helperText={note?.text} required />
      {justMe && <p className="text-meta text-[var(--text-muted)]">Just for you. Everyone can see it on the plan.</p>}

      <MoreOptions>
        <CheckRow type="checkbox" checked={values.hasTime} onChange={(hasTime) => onChange({ hasTime })} title="At a set time (otherwise it’s all day)" />
        {values.hasTime && (
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <Input label="Starts" type="time" value={values.startTime} onChange={(e) => onChange({ startTime: e.target.value })} />
            <Input label="Ends (optional)" type="time" value={values.endTime} onChange={(e) => onChange({ endTime: e.target.value })} />
          </div>
        )}

        <div>
          <span className="mb-2 block text-meta font-semibold text-[var(--text-primary)]">Place (optional)</span>
          {pickedPlace ? (
            <div className="flex items-center gap-2">
              <PlaceChip place={pickedPlace} compact />
              <Button variant="quiet" size="sm" onClick={onClearPlace}>
                Remove
              </Button>
            </div>
          ) : (
            <Button variant="secondary" size="sm" leftIcon={<Icon name="pin" size={20} />} onClick={onPickPlace}>
              Add a place
            </Button>
          )}
        </div>

        {!justMe && (
        <div className="space-y-2">
          <span className="block text-meta font-semibold text-[var(--text-primary)]">Cost (optional)</span>
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <MoneyField id="add-cost" aria-label="Cost" currency={values.costCurrency} ask={false} value={values.costAmount} onValueChange={(costAmount) => onChange({ costAmount })} placeholder="0.00" />
            <Select
              aria-label="Currency"
              value={values.costCurrency}
              onChange={(e) => onChange({ costCurrency: e.target.value })}
              options={Array.from(new Set([values.costCurrency, ...FREQUENT_CURRENCIES])).map((c) => ({ value: c, label: c }))}
            />
          </div>
          <MoneyQuestion text={values.costAmount} currency={values.costCurrency} onPick={(costAmount) => onChange({ costAmount })} />
          {values.costAmount.trim() !== '' && (
            <SegmentedControl
              fullWidth
              size="sm"
              value={values.costBasis}
              onChange={(costBasis) => onChange({ costBasis })}
              options={[
                { value: 'each', label: 'Each person' },
                { value: 'total_split', label: 'Total for the group' },
              ]}
            />
          )}
        </div>
        )}

        <TextArea label="Notes (optional)" value={values.notes} onChange={(e) => onChange({ notes: e.target.value })} rows={2} />

        {!justMe && attendees.length > 1 && (
          <div>
            <span className="mb-1 block text-meta font-semibold text-[var(--text-primary)]">Who’s going</span>
            <p className="mb-2 text-meta text-[var(--text-muted)]">{values.attendeeIds.length === 0 ? 'Everyone. Tap names to pick just some people.' : `${values.attendeeIds.length} chosen`}</p>
            <div className="flex flex-wrap gap-2">
              {selfId && (
                <Chip mark selected={onlyMe} onClick={() => onChange({ attendeeIds: onlyMe ? [] : [selfId] })}>
                  Just me
                </Chip>
              )}
              {attendees.map((a) => (
                <Chip mark key={a.id} selected={values.attendeeIds.includes(a.id)} onClick={() => toggleAttendee(a.id)}>
                  {a.name}
                </Chip>
              ))}
            </div>
          </div>
        )}
      </MoreOptions>
    </div>
  )
}
