import { useEffect, useState } from 'react'
import { Banner, Chip, Input } from '../../../components/ui'
import { fromMinorUnits } from '../../../lib/money'
import { parseMoneyInput, decimalOr } from '../../../lib/money/parseMoneyInput'
import { SERVICE_TAX_PERCENT_QUICK_SELECTS } from '../lib/adjustmentDistribution'
import { formatMoneyMinor } from '../lib/formatMoney'
import { WhichAmount } from '../editor/WhichAmount'
import { readHeld, canonicalText } from '../editor/heldMoney'
import { thirdDecimalMessage } from '../../../lib/money/thirdDecimal'
import { computeDraftReconciliation, setPrintedTotal, answerBox, answerAdjustment, type AdjustmentField, type ItemizedDraft } from './itemizedState'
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
const HEADINGS: Record<AdjustmentField, string> = {
  tip: 'Which tip did you mean?',
  discount: 'Which discount did you mean?',
  service: 'Which service amount did you mean?',
  tax: 'Which tax amount did you mean?',
  rounding: 'Which rounding did you mean?',
}

export function AdjustmentsPanel({ draft, onChange }: AdjustmentsPanelProps) {
  const reconciliation = computeDraftReconciliation(draft)
  const printedRead = draft.printedTotal.trim() === '' || (draft.printed?.text === draft.printedTotal && draft.printed.minor !== null) ? null : parseMoneyInput(draft.printedTotal, draft.currency)
  const printedProblem = printedRead && !printedRead.ok ? printedRead.reason : ((draft.printed?.minor != null && thirdDecimalMessage(draft.printed.minor, draft.currency)) || undefined)

  /** A money box's edit: its amount, or, when it cannot be read, its text kept (and nothing saves until it is put right). */
  const commit = (field: AdjustmentField, next: ItemizedDraft, text: string | null) => {
    const unreadable = { ...next.unreadable }
    const unreadableIn = { ...next.unreadableIn }
    if (text === null) delete unreadable[field]
    else {
      unreadable[field] = text
      unreadableIn[field] = next.currency
    }
    onChange({ ...next, unreadable: Object.keys(unreadable).length ? unreadable : undefined, unreadableIn })
  }
  /** An ambiguous box that has since moved to another currency: the two readings, as on every other box. */
  const which = (field: AdjustmentField) => {
    const text = draft.unreadable?.[field]
    const from = draft.unreadableIn?.[field]
    if (text === undefined || !from) return null
    const sign = /^\s*[-−–]/.test(text) ? -1 : 1
    return (
      <WhichAmount
        same
        boxId={`adjust-${field}`}
        place="items"
        heading={HEADINGS[field]}
        text={text}
        held={readHeld(text, from)}
        currency={draft.currency}
        onPick={(c) => {
          if (c.write === undefined) return onChange(answerAdjustment(draft, field, c.read!, from))
          const minor = sign * c.write
          const next =
            field === 'tip' || field === 'discount'
              ? { ...draft, adjustments: { ...draft.adjustments, [field === 'tip' ? 'tipMinor' : 'discountMinor']: c.write } }
              : { ...draft, [field === 'service' ? 'flatServiceMinor' : field === 'tax' ? 'flatTaxMinor' : 'roundingMinor']: minor }
          commit(field, next, null)
        }}
      />
    )
  }
  const box = (field: AdjustmentField) => ({ currency: draft.currency, unreadable: draft.unreadable?.[field] })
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
        <FlatMinorInput id="adjust-tip" label="Tip" {...box('tip')} minor={draft.adjustments.tipMinor} onCommit={(tipMinor, text) => commit('tip', { ...draft, adjustments: { ...draft.adjustments, tipMinor } }, text)} />
        <FlatMinorInput id="adjust-discount" label="Discount" {...box('discount')} minor={draft.adjustments.discountMinor} onCommit={(discountMinor, text) => commit('discount', { ...draft, adjustments: { ...draft.adjustments, discountMinor } }, text)} />
      </div>

      {which('tip')}
      {which('discount')}

      {/* Flat amounts printed on the receipt (no percent): added on top of the items. */}
      <div className="grid grid-cols-2 gap-3">
        <FlatMinorInput id="adjust-service" label="Service (amount)" {...box('service')} minor={draft.flatServiceMinor ?? 0} onCommit={(m, text) => commit('service', { ...draft, flatServiceMinor: m }, text)} />
        <FlatMinorInput id="adjust-tax" label="Tax (amount)" {...box('tax')} minor={draft.flatTaxMinor ?? 0} onCommit={(m, text) => commit('tax', { ...draft, flatTaxMinor: m }, text)} />
        <FlatMinorInput
          id="adjust-rounding"
          label="Rounding"
          {...box('rounding')}
          minor={draft.roundingMinor ?? 0}
          onCommit={(m, text) => commit('rounding', { ...draft, roundingMinor: m }, text)}
          allowNegative
          helperText="Can be negative"
        />
      </div>

      {which('service')}
      {which('tax')}
      {which('rounding')}

      <Input
        label="Printed total (from receipt)"
        inputMode="decimal"
        value={draft.printedTotal}
        onChange={(e) => onChange(setPrintedTotal(draft, e.target.value))}
        error={printedProblem}
      />
      <WhichAmount
        same
        place="items"
        heading="Which printed total did you mean?"
        text={draft.printedTotal}
        held={draft.printed}
        currency={draft.currency}
        onPick={(c) => onChange(c.write !== undefined ? setPrintedTotal(draft, canonicalText(c.write, draft.currency)) : answerBox(draft, null, 'printedTotal', c.read!, draft.printed?.text === draft.printedTotal ? draft.printed.currency : draft.currency))}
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
 * ("1.", "-") are not rewritten under the user's fingers. The text is read once,
 * as it is typed; it is rewritten from outside only when the held amount (or
 * its currency) changes, e.g. by a one-tap fix.
 */
function FlatMinorInput({
  id,
  label,
  currency,
  minor,
  unreadable,
  onCommit,
  allowNegative,
  helperText,
}: {
  id?: string
  label: string
  currency: string
  minor: number
  unreadable?: string
  /** `text` is set when what was typed cannot be read as an amount. */
  onCommit: (minor: number, text: string | null) => void
  allowNegative?: boolean
  helperText?: string
}) {
  const format = (m: number) => (m === 0 ? '' : String(fromMinorUnits(m, currency)))
  const read = (t: string) => {
    const negative = allowNegative && /^\s*[-−–]/.test(t)
    const r = parseMoneyInput(allowNegative ? t.replace(/^\s*[-−–+]/, '') : t, currency)
    const third = r.ok ? thirdDecimalMessage(r.minor, currency) : null
    return { minor: r.ok && !third ? (negative ? -r.minor : r.minor) : 0, problem: third ?? (r.ok || r.empty || (allowNegative && t.trim() === '-') ? null : r.reason) }
  }
  const [held, setHeld] = useState(() => ({ text: unreadable ?? format(minor), minor, currency }))
  if (held.minor !== minor || held.currency !== currency) setHeld({ text: unreadable ?? format(minor), minor, currency })
  return (
    <Input
      id={id}
      label={label}
      inputMode={allowNegative ? 'text' : 'decimal'}
      value={held.text}
      onChange={(e) => {
        const next = read(e.target.value)
        setHeld({ text: e.target.value, minor: next.minor, currency })
        onCommit(next.minor, next.problem ? e.target.value : null)
      }}
      placeholder="0.00"
      helperText={helperText}
      error={unreadable !== undefined ? (read(unreadable).problem ?? 'Type that amount again.') : undefined}
    />
  )
}
