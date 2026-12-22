import { Icon, Modal, Row, type IconName } from '../ui'

export interface TripMenuEntry {
  key: string
  icon: IconName
  label: string
  /** Cannot be undone: drawn in red. */
  danger?: boolean
  /** Runs after the menu has been asked to close. */
  onSelect: () => void
}

export interface TripMenuProps {
  isOpen: boolean
  onClose: () => void
  /** Each group after the first sits under a small gap; empty ones are left out. */
  groups: TripMenuEntry[][]
}

/** The trip's menu as a sheet. */
export function TripMenu({ isOpen, onClose, groups }: TripMenuProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Trip menu">
      <div className="-mx-4 space-y-4">
        {groups
          .filter((g) => g.length > 0)
          .map((group) => (
            <div key={group[0].key}>
              {group.map((e) => (
                <Row
                  key={e.key}
                  leading={<Icon name={e.icon} className={e.danger ? 'text-[var(--text-danger)]' : ''} />}
                  title={e.danger ? <span className="text-[var(--text-danger)]">{e.label}</span> : e.label}
                  onClick={() => {
                    onClose()
                    e.onSelect()
                  }}
                />
              ))}
            </div>
          ))}
      </div>
    </Modal>
  )
}
