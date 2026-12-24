import { useState } from 'react'
import { Chip, Icon, Modal, Row } from '../../../components/ui'
import { ALL_CATEGORIES, categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { EMPTY_FILTERS, type ExpenseFilterState } from '../expenses-tab/ExpenseFilters'

export interface MoneyFilterChipsProps {
  filters: ExpenseFilterState
  onChange: (updater: (prev: ExpenseFilterState) => ExpenseFilterState) => void
  /** The current user's id, for "Paid by me" and "My part". */
  currentUserId: string | undefined
}

/** All · Paid by me · My part · Not claimed · Category. "All" clears every chip. */
export function MoneyFilterChips({ filters, onChange, currentUserId }: MoneyFilterChipsProps) {
  const [picking, setPicking] = useState(false)
  const isAll = !filters.category && !filters.paidById && !filters.partOfId && !filters.unclaimedOnly
  const toggle = (key: 'paidById' | 'partOfId') => onChange((f) => ({ ...f, [key]: f[key] ? null : (currentUserId ?? null) }))
  const pick = (category: string | null) => {
    onChange((f) => ({ ...f, category }))
    setPicking(false)
  }
  const check = (on: boolean) => (on ? <Icon name="check" label="Chosen" /> : undefined)

  return (
    <div className="flex flex-wrap gap-3">
      <Chip selected={isAll} onClick={() => onChange(() => EMPTY_FILTERS)}>
        All
      </Chip>
      <Chip selected={!!filters.paidById} onClick={() => toggle('paidById')}>
        Paid by me
      </Chip>
      <Chip selected={!!filters.partOfId} onClick={() => toggle('partOfId')}>
        My part
      </Chip>
      <Chip selected={filters.unclaimedOnly} onClick={() => onChange((f) => ({ ...f, unclaimedOnly: !f.unclaimedOnly }))}>
        Not picked yet
      </Chip>
      <Chip selected={!!filters.category} onClick={() => setPicking(true)} aria-haspopup="dialog">
        {filters.category ? categoryLabel(filters.category) : 'Category'}
        <Icon name="down" size={20} className="ml-1 inline align-text-bottom" />
      </Chip>
      <Modal isOpen={picking} onClose={() => setPicking(false)} title="Category" size="sm">
        <div className="-mx-[16px]">
          <Row title="All categories" trailing={check(!filters.category)} chevron={false} onClick={() => pick(null)} />
          {ALL_CATEGORIES.map((c) => (
            <Row key={c} leading={<Icon name={categoryIcon(c)} />} title={categoryLabel(c)} trailing={check(filters.category === c)} chevron={false} onClick={() => pick(c)} />
          ))}
        </div>
      </Modal>
    </div>
  )
}
