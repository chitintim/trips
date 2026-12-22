import { deviceZone, formatDay, isYmd, todayInZone } from '../../../lib/time'
import { useState } from 'react'
import { Button, Card, EmptyState, Modal, OptionCard, Section, Select, SegmentedControl, Skeleton, useToast } from '../../../components/ui'
import { effectiveLabel, type ActionsScope, type AdminChatTripRow, type SiteMode, type TripActionsSetting, type TripChatSetting } from '../lib/chatSettings'
import { useAdminChatSettings, useSetAdminChatSettings, useSetTripChatSettings } from '../lib/useChatSettings'

const MODE_OPTIONS: { value: SiteMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'answers', label: 'Answers only' },
  { value: 'actions', label: 'Answers and actions' },
]
const SCOPE_OPTIONS: { value: ActionsScope; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming trips' },
  { value: 'all', label: 'All trips' },
]
const CHAT_OPTIONS = [
  { value: 'inherit', label: 'Follow site' },
  { value: 'off', label: 'Off' },
]
const ACTIONS_OPTIONS = [
  { value: 'inherit', label: 'Follow site' },
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
]

const th = 'px-2 py-2 text-left text-meta font-medium text-[var(--text-muted)] first:pl-4 last:pr-4'
const td = 'px-2 py-2 align-middle first:pl-4 last:pr-4'

const formatDate = (d: string | null) => (d ? formatDay(isYmd(d) ? d : todayInZone(d, deviceZone()), { year: true }) : '')
const dates = (r: AdminChatTripRow) => (r.startDate || r.endDate ? [formatDate(r.startDate), formatDate(r.endDate)].filter(Boolean).join(' to ') : 'No dates')

function TripRow({ row }: { row: AdminChatTripRow }) {
  const { showToast } = useToast()
  const save = useSetTripChatSettings(row.tripId)
  const change = (v: { chat?: TripChatSetting; actions?: TripActionsSetting }) =>
    save.mutate(v, { onError: (e) => showToast({ type: 'error', message: "Couldn't save that", description: (e as Error).message }) })
  return (
    <tr className="border-t border-[var(--border-subtle)]">
      <td className={td}>{row.name}</td>
      <td className={`${td} whitespace-nowrap`}>{dates(row)}</td>
      <td className={td}>
        <Select
          aria-label={`Assistant on ${row.name}`}
          options={CHAT_OPTIONS}
          value={row.chat}
          disabled={save.isPending}
          onChange={(e) => change({ chat: e.target.value as TripChatSetting })}
        />
      </td>
      <td className={td}>
        <Select
          aria-label={`Actions on ${row.name}`}
          options={ACTIONS_OPTIONS}
          value={row.actions}
          disabled={save.isPending}
          onChange={(e) => change({ actions: e.target.value as TripActionsSetting })}
        />
      </td>
      <td className={`${td} whitespace-nowrap`}>{effectiveLabel(row.effectiveChat, row.effectiveActions)}</td>
    </tr>
  )
}

/** Dashboard -> "Assistant" tab. Rendered only for site admins (same gate as "AI usage"; the RPCs enforce it too). */
export function AdminAssistantTab() {
  const { showToast } = useToast()
  const { data, isLoading, isError, refetch } = useAdminChatSettings(true)
  const save = useSetAdminChatSettings()
  const [confirmOff, setConfirmOff] = useState(false)

  if (isLoading) return <Skeleton variant="list" lines={4} />
  if (isError || !data) {
    return (
      <EmptyState
        title="Couldn't load the assistant settings."
        action={
          <Button variant="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        }
      />
    )
  }

  const apply = (v: { mode?: SiteMode; actionsScope?: ActionsScope }) =>
    save.mutate(v, { onError: (e) => showToast({ type: 'error', message: "Couldn't save that", description: (e as Error).message }) })

  const onMode = (mode: SiteMode) => {
    if (mode === data.mode) return
    if (mode === 'off') setConfirmOff(true)
    else apply({ mode })
  }
  const scopeDisabled = data.mode !== 'actions'

  return (
    <div className="space-y-6">
      <Section title="Assistant">
        <Card>
          <p className="text-body text-[var(--text-secondary)]">What the assistant does across the whole site. Each trip can switch it off, and you can switch actions on for one trip below.</p>

          <div className="mt-4 space-y-4">
            <div role="radiogroup" aria-label="Assistant mode" className="space-y-2">
              {MODE_OPTIONS.map((o) => (
                <OptionCard key={o.value} kind="one" title={o.label} selected={data.mode === o.value} disabled={save.isPending} onClick={() => onMode(o.value)} />
              ))}
            </div>
            <div>
              <p className="mb-1 text-meta font-semibold text-[var(--text-primary)]">Let it make changes on</p>
              <SegmentedControl
                fullWidth
                aria-label="Where actions are allowed"
                options={SCOPE_OPTIONS.map((o) => ({ ...o, disabled: scopeDisabled || save.isPending }))}
                value={data.actionsScope}
                onChange={(actionsScope) => apply({ actionsScope })}
              />
              {scopeDisabled && <p className="mt-1 text-meta text-[var(--text-muted)]">Only applies when the assistant is set to Answers and actions.</p>}
            </div>
          </div>
        </Card>
      </Section>

      <Section title="By trip">
        {data.trips.length === 0 ? (
          <p className="text-body text-[var(--text-secondary)]">No trips yet.</p>
        ) : (
          <Card noPadding>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-body">
                <thead>
                  <tr>
                    {['Trip', 'Dates', 'Assistant', 'Actions', 'Result'].map((h) => (
                      <th key={h} className={th}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.trips.map((r) => (
                    <TripRow key={r.tripId} row={r} />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </Section>

      <Modal isOpen={confirmOff} onClose={() => setConfirmOff(false)} size="sm" title="Switch the assistant off?">
        <p className="text-body text-[var(--text-secondary)]">The assistant disappears for everyone on every trip, and anything it suggested but nobody has confirmed yet can no longer be confirmed. You can switch it back on at any time.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirmOff(false)}>
            Keep it
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmOff(false)
              apply({ mode: 'off' })
            }}
          >
            Switch off
          </Button>
        </div>
      </Modal>
    </div>
  )
}
