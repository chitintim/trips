import { deviceZone, formatDay, isYmd, todayInZone } from '../../../lib/time'
import { useState } from 'react'
import { Button, Card, DataList, EmptyState, Modal, OptionCard, Section, Select, SegmentedControl, Skeleton, useToast, type DataColumn } from '../../../components/ui'
import { effectiveLabel, type ActionsScope, type AdminChatTripRow, type SiteMode, type TripActionsSetting, type TripChatSetting } from '../lib/chatSettings'
import { useAdminChatSettings, useSavingTripChat, useSetAdminChatSettings, useSetTripChatSettings } from '../lib/useChatSettings'
import { loadView } from '../../../lib/queries/loadView'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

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
  { value: 'inherit', label: 'Same as the whole site' },
  { value: 'off', label: 'Off' },
]
const ACTIONS_OPTIONS = [
  { value: 'inherit', label: 'Same as the whole site' },
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
]

const formatDate = (d: string | null) => (d ? formatDay(isYmd(d) ? d : todayInZone(d, deviceZone()), { year: true }) : '')
const dates = (r: AdminChatTripRow) => (r.startDate || r.endDate ? [formatDate(r.startDate), formatDate(r.endDate)].filter(Boolean).join(' to ') : 'No dates')

/** One of a trip's two switches, in the table or in the phone's row. */
function TripSelect({ row, setting }: { row: AdminChatTripRow; setting: 'chat' | 'actions' }) {
  const { showToast } = useToast()
  const save = useSetTripChatSettings(row.tripId)
  const saving = useSavingTripChat(row.tripId)
  return (
    <div className="w-60 max-w-full text-left">
      <Select
        aria-label={`${setting === 'chat' ? 'Assistant' : 'Actions'} on ${row.name}`}
        options={setting === 'chat' ? CHAT_OPTIONS : ACTIONS_OPTIONS}
        value={row[setting]}
        disabled={saving}
        onChange={(e) =>
          save.mutate(
            setting === 'chat' ? { chat: e.target.value as TripChatSetting } : { actions: e.target.value as TripActionsSetting },
            { onError: (err) => showToast({ type: 'error', message: "Couldn't save that", description: friendlyMessage(err) }) },
          )
        }
      />
    </div>
  )
}

const TRIP_COLUMNS: DataColumn<AdminChatTripRow>[] = [
  { key: 'trip', header: 'Trip', cell: (r) => <span className="wrap-anywhere">{r.name}</span>, phone: 'title' },
  { key: 'dates', header: 'Dates', cell: dates },
  { key: 'chat', header: 'Assistant', cell: (r) => <TripSelect row={r} setting="chat" /> },
  { key: 'actions', header: 'Actions', cell: (r) => <TripSelect row={r} setting="actions" /> },
  { key: 'result', header: 'Result', cell: (r) => effectiveLabel(r.effectiveChat, r.effectiveActions) },
]

/** Dashboard -> "Assistant" tab. Rendered only for site admins (same gate as "AI usage"; the RPCs enforce it too). */
export function AdminAssistantTab() {
  const { showToast } = useToast()
  const settings = useAdminChatSettings(true)
  const { data, refetch } = settings
  const view = loadView(settings)
  const save = useSetAdminChatSettings()
  const [confirmOff, setConfirmOff] = useState(false)

  if (view === 'loading') return <Skeleton variant="list" lines={4} />
  if (view === 'failed' || !data) {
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
    save.mutate(v, { onError: (e) => showToast({ type: 'error', message: "Couldn't save that", description: friendlyMessage(e) }) })

  const onMode = (mode: SiteMode) => {
    if (mode === data.mode) return
    if (mode === 'off') setConfirmOff(true)
    else apply({ mode })
  }
  const scopeDisabled = data.mode !== 'actions'

  return (
    <div className="space-y-6">
      {/* One width for the whole tab: the settings and the table under them both use the page. */}
      <Section title="Assistant">
        <Card>
          <p className="text-body text-[var(--text-secondary)]">What the assistant does across the whole site. Each trip can switch it off, and you can switch actions on for one trip below.</p>

          <div className="mt-4 space-y-4">
            <div role="radiogroup" data-arrows="focus" aria-label="Assistant mode" className="space-y-2">
              {MODE_OPTIONS.map((o) => (
                <OptionCard key={o.value} kind="one" title={o.label} selected={data.mode === o.value} disabled={save.isPending} onClick={() => onMode(o.value)} />
              ))}
            </div>
            <div>
              <p className="mb-1 text-meta font-semibold text-[var(--text-primary)]">Let it make changes on</p>
              <SegmentedControl
                fullWidth
                // side by side while the words fit, one under another at large text
                className="grid! grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] [&_span]:whitespace-normal!"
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
        <DataList label="The assistant by trip" columns={TRIP_COLUMNS} rows={data.trips} rowKey={(r) => r.tripId} empty="No trips yet." />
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
