import { useState } from 'react'
import { Chip, Icon, Modal, Row } from '../../../components/ui'
import { ALL_CATEGORIES, categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { EMPTY_FILTERS, type ExpenseFilterState } from '../expenses-tab/ExpenseFilters'

export interface MoneyFilterChipsProps {
  filters: ExpenseFilterState
  onChange: (updater: (prev: ExpenseFilterState) => ExpenseFilterState) => void
  /** The current user's id, so "Mine" can toggle the personId filter to self. */
  currentUserId: string | undefined
}

/** All · Mine · Unclaimed · Category. "All" clears every filter; "Mine" is paid by me, split to me, or claimed by me. */
export function MoneyFilterChips({ filters, onChange, currentUserId }: MoneyFilterChipsProps) {
  const [picking, setPicking] = useState(false)
  const isAll = !filters.category && !filters.personId && !filters.unclaimedOnly
  const isMine = !!filters.personId && filters.personId === currentUserId
  const pick = (category: string | null) => {
    onChange((f) => ({ ...f, category }))
    setPicking(false)
  }
  const check = (on: boolean) => (on ? <Icon name="check" label="Chosen" /> : undefined)

  return (
    <div className="flex flex-wrap gap-2">
      <Chip selected={isAll} onClick={() => onChange(() => EMPTY_FILTERS)}>
        All
      </Chip>
      <Chip selected={isMine} onClick={() => onChange((f) => ({ ...f, personId: f.personId === currentUserId ? null : currentUserId ?? null }))}>
        Mine
      </Chip>
      <Chip selected={filters.unclaimedOnly} onClick={() => onChange((f) => ({ ...f, unclaimedOnly: !f.unclaimedOnly }))}>
        Unclaimed
      </Chip>
      <Chip selected={!!filters.category} onClick={() => setPicking(true)} aria-haspopup="dialog">
        {filters.category ? categoryLabel(filters.category) : 'Category'}
        <Icon name="down" size={20} className="ml-1 inline align-text-bottom" />
      </Chip>
      <Modal isOpen={picking} onClose={() => setPicking(false)} title="Category" size="sm">
        <div className="-mx-4">
          <Row title="All categories" trailing={check(!filters.category)} chevron={false} onClick={() => pick(null)} />
          {ALL_CATEGORIES.map((c) => (
            <Row key={c} leading={<Icon name={categoryIcon(c)} />} title={categoryLabel(c)} trailing={check(filters.category === c)} chevron={false} onClick={() => pick(c)} />
          ))}
        </div>
      </Modal>
    </div>
  )
}
