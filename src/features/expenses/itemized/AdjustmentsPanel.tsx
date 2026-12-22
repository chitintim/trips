import { useEffect, useState } from 'react'
import { Banner, Chip, Input } from '../../../components/ui'
import { fromMinorUnits } from '../../../lib/money'
import { parseMoneyInput, decimalOr } from '../../../lib/money/parseMoneyInput'
import { SERVICE_TAX_PERCENT_QUICK_SELECTS } from '../lib/adjustmentDistribution'
import { formatMoneyMinor } from '../lib/formatMoney'
import { computeDraftReconciliation, type ItemizedDraft } from './itemizedState'
import type { AdjustmentMode } from '../lib/adjustmentDistribution'

export interface AdjustmentsPanelProps {
  draft: ItemizedDraft
  onChange: (next: ItemizedDraft) => void
}

const MODE_OPTIONS: Array<{ value: AdjustmentMode; label: string }> = [
  { value: 'included', label: 'Included in prices' },
  { value: 'added_on_top', label: 'Added on top' },
  { value: 'none', label: 'None' },
]

/**
 * Adjustments review panel (plan §10 #3): service charge & tax as
 * segmented choices + percent quick-selects (5/8/10/12.5/15/18/20) + tip +
 * discounts, with a live reconciliation bar showing Σitems ± adjustments
 * vs printed total (green when exact, amber with delta otherwise).
 */
export function AdjustmentsPanel({ draft, onChange }: AdjustmentsPanelProps) {
  const reconciliation = computeDraftReconciliation(draft)

  const updateTax = (patch: Partial<ItemizedDraft['adjustments']['tax']>) =>
    onChange({ ...draft, adjustments: { ...draft.adjustments, tax: { ...draft.adjustments.tax, ...patch } } })

  const updateService = (patch: Partial<ItemizedDraft['adjustments']['service']>) =>
    onChange({ ...draft, adjustments: { ...draft.adjustments, service: { ...draft.adjustments.service, ...patch } } })

  return (
    <div className="space-y-4">
      {/* Tax */}
      <div>
        <ModeChoice label="Tax" value={draft.adjustments.tax.mode} onChange={(mode) => updateTax({ mode })} />
        {draft.adjustments.tax.mode === 'added_on_top' && (
          <PercentQuickSelects value={draft.adjustments.tax.percent} onChange={(percent) => updateTax({ percent })} />
        )}
      </div>

      {/* Service charge */}
      <div>
        <ModeChoice label="Service charge" value={draft.adjustments.service.mode} onChange={(mode) => updateService({ mode })} />
        {draft.adjustments.service.mode === 'added_on_top' && (
          <PercentQuickSelects value={draft.adjustments.service.percent} onChange={(percent) => updateService({ percent })} />
        )}
      </div>

      {/* Tip + discount */}
      <div className="grid grid-cols-2 gap-3">
        <FlatMinorInput
          label="Tip"
          currency={draft.currency}
          minor={draft.adjustments.tipMinor}
          onCommit={(tipMinor) => onChange({ ...draft, adjustments: { ...draft.adjustments, tipMinor } })}
        />
        <FlatMinorInput
          label="Discount"
          currency={draft.currency}
          minor={draft.adjustments.discountMinor}
          onCommit={(discountMinor) => onChange({ ...draft, adjustments: { ...draft.adjustments, discountMinor } })}
        />
      </div>

      {/* Flat amounts printed on the receipt (no percent): added on top of the items. */}
      <div className="grid grid-cols-2 gap-3">
        <FlatMinorInput label="Service (amount)" currency={draft.currency} minor={draft.flatServiceMinor ?? 0} onCommit={(m) => onChange({ ...draft, flatServiceMinor: m })} />
        <FlatMinorInput label="Tax (amount)" currency={draft.currency} minor={draft.flatTaxMinor ?? 0} onCommit={(m) => onChange({ ...draft, flatTaxMinor: m })} />
        <FlatMinorInput
          label="Rounding"
          currency={draft.currency}
          minor={draft.roundingMinor ?? 0}
          onCommit={(m) => onChange({ ...draft, roundingMinor: m })}
          allowNegative
          helperText="Can be negative"
        />
      </div>

      <Input
        label="Printed total (from receipt)"
        inputMode="decimal"
        value={draft.printedTotal}
        onChange={(e) => onChange({ ...draft, printedTotal: e.target.value })}
      />

      {/* Live reconciliation bar */}
      <Banner tone={reconciliation.isExact ? 'success' : 'warn'} role="status">
        <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
          <span>{reconciliation.isExact ? 'Reconciled exactly' : "Doesn't reconcile"}</span>
          <span className="tabular-nums">{formatMoneyMinor(reconciliation.computedTotalMinor, draft.currency)}</span>
        </div>
        {!reconciliation.isExact && (
          <p className="mt-1 text-meta">
            Off by {formatMoneyMinor(Math.abs(reconciliation.deltaMinor), draft.currency)} vs printed total{' '}
            {formatMoneyMinor(reconciliation.printedTotalMinor, draft.currency)}.
          </p>
        )}
      </Banner>
    </div>
  )
}

function ModeChoice({ label, value, onChange }: { label: string; value: AdjustmentMode; onChange: (mode: AdjustmentMode) => void }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-2 text-meta font-semibold text-[var(--text-secondary)]">{label}</p>
      <div className="flex flex-wrap gap-2">
        {MODE_OPTIONS.map((o) => (
          <Chip key={o.value} selected={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}
          </Chip>
        ))}
      </div>
    </div>
  )
}

function PercentQuickSelects({ value, onChange }: { value: number; onChange: (percent: number) => void }) {
  // The box keeps what was typed ("12," on the way to "12,5"); it is rewritten from outside only when the committed percent changes (a quick-select tap).
  const [text, setText] = useState(() => (value === 0 ? '' : String(value)))
  useEffect(() => {
    setText((current) => (decimalOr(current, 0, { maxDecimals: 2 }) === value ? current : value === 0 ? '' : String(value)))
  }, [value])
  return (
    <div className="flex flex-wrap gap-2 mt-2">
      {SERVICE_TAX_PERCENT_QUICK_SELECTS.map((pct) => (
        <Chip key={pct} selected={value === pct} onClick={() => onChange(pct)}>
          {pct}%
        </Chip>
      ))}
      <input
        type="text"
        inputMode="decimal"
        aria-label="Custom percentage"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onChange(decimalOr(e.target.value, 0, { maxDecimals: 2 }))
        }}
        placeholder="Custom %"
        className="w-28 min-h-11 px-3 rounded-full border border-[var(--border-control)] bg-[var(--surface-raised)] text-body focus-visible:outline-2 focus-visible:outline-[var(--action)]"
      />
    </div>
  )
}

/**
 * Money field in minor units with its own text state, so half-typed values
 * ("1.", "-") are not rewritten under the user's fingers. Resets from the
 * outside only when the committed amount changes (e.g. a one-tap fix).
 */
function FlatMinorInput({
  label,
  currency,
  minor,
  onCommit,
  allowNegative,
  helperText,
}: {
  label: string
  currency: string
  minor: number
  onCommit: (minor: number) => void
  allowNegative?: boolean
  helperText?: string
}) {
  const format = (m: number) => (m === 0 ? '' : String(fromMinorUnits(m, currency)))
  const parse = (t: string) => {
    const negative = allowNegative && /^\s*[-−–]/.test(t)
    const r = parseMoneyInput(t.replace(/^\s*[-−–+]/, ''), currency)
    return r.ok ? (negative ? -r.minor : r.minor) : 0
  }
  const [text, setText] = useState(() => format(minor))
  useEffect(() => {
    setText((current) => (parse(current) === minor ? current : format(minor)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minor, currency])
  return (
    <Input
      label={label}
      inputMode={allowNegative ? 'text' : 'decimal'}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onCommit(parse(e.target.value))
      }}
      placeholder="0.00"
      helperText={helperText}
    />
  )
}
