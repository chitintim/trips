import { Input, Button, Badge, Icon, IconButton } from '../../../components/ui'
import { useStayPut } from '../../../components/ui/useStayPut'
import { formatMoneyMinor } from '../lib/formatMoney'
import { currencyWords } from '../editor/readCurrency'
import { WhichAmount } from '../editor/WhichAmount'
import { canonicalText } from '../editor/heldMoney'
import { addLineItem, removeLineItem, restoreLineItem, setLineAmount, answerBox, validateDraftLines, draftItemSubtotalsMinor, type ItemizedDraft } from './itemizedState'

export interface LineItemEditorProps {
  draft: ItemizedDraft
  onChange: (next: ItemizedDraft) => void
  /** The items as they were read: a price that still matches says "as printed". */
  printed: ItemizedDraft
}

/**
 * Line-item editor (plan §10 #3): qty/unit/total with printed_field
 * awareness -- a small badge flags which field was actually printed on the
 * receipt (or "ambiguous", prompting the user to double check) so quantity
 * vs unit-price vs line-total disagreements are visible, not silently
 * papered over.
 */
export function LineItemEditor({ draft, onChange, printed }: LineItemEditorProps) {
  const asPrinted = (line: ItemizedDraft['lineItems'][number], field: 'unitPrice' | 'lineTotal') => {
    const on = field === 'unitPrice' ? 'unit_price' : 'line_total'
    const read = printed.lineItems.find((l) => l.lineNumber === line.lineNumber)
    return (line.printedField === on || line.printedField === 'both') && read?.[field] === line[field] ? 'as printed' : undefined
  }

  const updateLine = (lineNumber: number, patch: Partial<ItemizedDraft['lineItems'][number]>) => {
    onChange({
      ...draft,
      lineItems: draft.lineItems.map((l) => (l.lineNumber === lineNumber ? { ...l, ...patch } : l)),
    })
  }

  const problems = validateDraftLines(draft)
  const problemFor = (lineNumber: number, field: 'name' | 'quantity' | 'unitPrice' | 'lineTotal') =>
    problems.find((p) => p.lineNumber === lineNumber && p.field === field)?.message

  const itemsTotalMinor = draftItemSubtotalsMinor(draft).reduce((sum, v) => sum + v, 0)
  const removed = draft.removed?.[draft.removed.length - 1]
  // A reading picked takes its two buttons away: the focus stays on that line.
  const stayPut = useStayPut()

  return (
    <div ref={stayPut} className="space-y-3">
      {draft.lineItems.map((line) => (
        <div key={line.lineNumber} data-stay="" className="border-b border-[var(--border-subtle)] pb-3 space-y-2">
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

          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5rem),1fr))] gap-2 items-start">
            <Input
              label="Qty"
              inputMode="decimal"
              value={line.quantity}
              onChange={(e) => updateLine(line.lineNumber, { quantity: e.target.value })}
              error={problemFor(line.lineNumber, 'quantity')}
            />
            <Input
              id={`line-${line.lineNumber}-unitPrice`}
              label="Unit price"
              inputMode="decimal"
              value={line.unitPrice}
              onChange={(e) => onChange(setLineAmount(draft, line.lineNumber, 'unitPrice', e.target.value))}
              error={problemFor(line.lineNumber, 'unitPrice')}
              helperText={asPrinted(line, 'unitPrice')}
            />
            <Input
              id={`line-${line.lineNumber}-lineTotal`}
              label="Line total"
              inputMode="decimal"
              value={line.lineTotal}
              onChange={(e) => onChange(setLineAmount(draft, line.lineNumber, 'lineTotal', e.target.value))}
              error={problemFor(line.lineNumber, 'lineTotal')}
              helperText={asPrinted(line, 'lineTotal')}
            />
          </div>

          {(['unitPrice', 'lineTotal'] as const).map((field) => {
            const held = field === 'unitPrice' ? line.unit : line.total
            return (
              <WhichAmount
                key={field}
                same
                boxId={`line-${line.lineNumber}-${field}`}
                place="items"
                heading={`Which ${field === 'unitPrice' ? 'unit price' : 'line total'} did you mean for ${line.nameEnglish || line.nameOriginal || `Item ${line.lineNumber}`}?`}
                text={line[field]}
                held={held}
                currency={draft.currency}
                onPick={(c) =>
                  onChange(c.write !== undefined ? setLineAmount(draft, line.lineNumber, field, canonicalText(c.write, draft.currency)) : answerBox(draft, line.lineNumber, field, c.read!, held?.text === line[field] ? held.currency : draft.currency))
                }
              />
            )
          })}

          {line.printedField === 'ambiguous' && !line.byHand && (
            <Badge variant="warning" wrap>Unclear which field was printed. Please check.</Badge>
          )}
        </div>
      ))}

      {removed && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-meta text-[var(--text-secondary)]">
            Removed {removed.line.nameEnglish || removed.line.nameOriginal || 'an item'}.
            {removed.currency !== draft.currency && ` To put it back, change the expense to ${currencyWords(removed.currency)}.`}
          </p>
          {removed.currency === draft.currency && (
            <Button variant="quiet" size="sm" onClick={() => onChange(restoreLineItem(draft))}>
              Undo
            </Button>
          )}
        </div>
      )}

      <Button variant="secondary" size="sm" onClick={() => onChange(addLineItem(draft))} leftIcon={<Icon name="add" size={20} />}>
        Add item
      </Button>

      <p className="text-meta text-[var(--text-muted)] text-right">
        Items subtotal: <span className="font-medium text-[var(--text-primary)]">{formatMoneyMinor(itemsTotalMinor, draft.currency)}</span>
      </p>
    </div>
  )
}
