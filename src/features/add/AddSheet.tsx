import { Icon, Modal, Row } from '../../components/ui'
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
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add">
      <div className="-mx-4">
        {items.map((item) => (
          <Row
            key={item.key}
            leading={<Icon name={item.icon} />}
            title={item.title}
            meta={item.hint}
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
