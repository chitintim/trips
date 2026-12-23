import { Icon, Modal, Row } from '../../components/ui'
import { useOnline } from '../../lib/useOnline'
import type { AddSheetItem, AddSheetKey } from './lib/addSheetItems'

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
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add">
      <div className="-mx-4">
        {items.map((item) => (
          <Row
            key={item.key}
            leading={<Icon name={item.icon} />}
            title={item.title}
            meta={online ? item.hint : item.key === 'expense' ? 'Kept on this phone until you add it' : 'Needs signal'}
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
