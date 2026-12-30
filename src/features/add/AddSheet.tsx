import { Icon, Modal, Row } from '../../components/ui'
import { useEffect } from 'react'
import { useOnline } from '../../lib/useOnline'
import { preloadExpenseEditor } from '../expenses/editor/loadExpenseEditor'
import type { AddSheetItem, AddSheetKey } from './lib/addSheetItems'
import { usePreloadExpenseForm } from './lib/preloadForm'

export interface AddSheetProps {
  isOpen: boolean
  onClose: () => void
  items: AddSheetItem[]
  /** Called after the sheet has been asked to close; the caller opens the real form. */
  onPick: (key: AddSheetKey) => void
}

/** What the bottom bar's Add offers: the same sheet on every tab. */
export function AddSheet({ isOpen, onClose, items, onPick }: AddSheetProps) {
  // Without signal an expense can still be written down (the form keeps it); everything else waits.
  const online = useOnline()
  // Mounted with the trip page, so this is also where the expense form is fetched ahead of being asked for.
  usePreloadExpenseForm()
  useEffect(() => {
    if (isOpen && items.some((item) => item.key === 'expense')) void preloadExpenseEditor()
  }, [isOpen, items])
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add">
      <div className="-mx-[16px]">
        {items.map((item) => (
          <Row
            key={item.key}
            leading={<Icon name={item.icon} />}
            title={item.title}
            meta={online ? item.hint : item.key === 'expense' ? 'A new expense is saved on this phone. Add it to the trip later.' : 'Needs signal'}
            write={item.key !== 'expense'}
            onClick={() => {
              onClose()
              onPick(item.key)
            }}
          />
        ))}
      </div>
    </Modal>
  )
}
