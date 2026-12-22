import { Input, Button, Badge, Icon, IconButton } from '../../../components/ui'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { formatMoneyMinor } from '../lib/formatMoney'
import { addLineItem, removeLineItem, validateDraftLines, type ItemizedDraft } from './itemizedState'

export interface LineItemEditorProps {
  draft: ItemizedDraft
  onChange: (next: ItemizedDraft) => void
}

/**
 * Line-item editor (plan §10 #3): qty/unit/total with printed_field
 * awareness -- a small badge flags which field was actually printed on the
 * receipt (or "ambiguous", prompting the user to double check) so quantity
 * vs unit-price vs line-total disagreements are visible, not silently
 * papered over.
 */
export function LineItemEditor({ draft, onChange }: LineItemEditorProps) {
  const updateLine = (lineNumber: number, patch: Partial<ItemizedDraft['lineItems'][number]>) => {
    onChange({
      ...draft,
      lineItems: draft.lineItems.map((l) => (l.lineNumber === lineNumber ? { ...l, ...patch } : l)),
    })
  }

  const problems = validateDraftLines(draft)
  const problemFor = (lineNumber: number, field: 'name' | 'quantity' | 'unitPrice' | 'lineTotal') =>
    problems.find((p) => p.lineNumber === lineNumber && p.field === field)?.message

  const itemsTotalMinor = draft.lineItems.reduce((sum, l) => {
    const parsed = parseMoneyInput(l.lineTotal, draft.currency)
    return sum + (parsed.ok ? parsed.minor : 0)
  }, 0)

  return (
    <div className="space-y-3">
      {draft.lineItems.map((line) => (
        <div key={line.lineNumber} className="border-b border-[var(--border-subtle)] pb-3 space-y-2">
          <div className="flex items-start gap-2">
            <Input
              value={line.nameOriginal}
              onChange={(e) => updateLine(line.lineNumber, { nameOriginal: e.target.value })}
              placeholder="Item name"
              error={problemFor(line.lineNumber, 'name')}
              aria-label="Item name"
              className="flex-1"
            />
            <IconButton icon="delete" label="Remove line item" onClick={() => onChange(removeLineItem(draft, line.lineNumber))} />
          </div>

          {line.nameEnglish !== undefined && line.nameOriginal !== line.nameEnglish && (
            <Input
              value={line.nameEnglish}
              onChange={(e) => updateLine(line.lineNumber, { nameEnglish: e.target.value })}
              placeholder="English translation (optional)"
              aria-label="English translation"
            />
          )}

          <div className="grid grid-cols-3 gap-2 items-end">
            <Input
              label="Qty"
              inputMode="decimal"
              value={line.quantity}
              onChange={(e) => updateLine(line.lineNumber, { quantity: e.target.value })}
              error={problemFor(line.lineNumber, 'quantity')}
            />
            <Input
              label="Unit price"
              inputMode="decimal"
              value={line.unitPrice}
              onChange={(e) => updateLine(line.lineNumber, { unitPrice: e.target.value })}
              error={problemFor(line.lineNumber, 'unitPrice')}
              success={line.printedField === 'unit_price' || line.printedField === 'both'}
            />
            <Input
              label="Line total"
              inputMode="decimal"
              value={line.lineTotal}
              onChange={(e) => updateLine(line.lineNumber, { lineTotal: e.target.value })}
              error={problemFor(line.lineNumber, 'lineTotal')}
              success={line.printedField === 'line_total' || line.printedField === 'both'}
            />
          </div>

          {line.printedField === 'ambiguous' && (
            <Badge variant="warning" wrap>Unclear which field was printed. Please check.</Badge>
          )}
        </div>
      ))}

      <Button variant="secondary" size="sm" onClick={() => onChange(addLineItem(draft))} leftIcon={<Icon name="add" size={20} />}>
        Add item
      </Button>

      <p className="text-meta text-[var(--text-muted)] text-right">
        Items subtotal: <span className="font-medium text-[var(--text-primary)]">{formatMoneyMinor(itemsTotalMinor, draft.currency)}</span>
      </p>
    </div>
  )
}
