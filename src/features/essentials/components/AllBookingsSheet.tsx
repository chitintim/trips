import { MetaText } from '../../../components/ui/MetaText'
import { Card, Modal, Row } from '../../../components/ui'
import { CopyText } from '../../../components/ui/CopyText'
import { formatDay } from '../../../lib/time/format'
import type { BookingView } from '../lib/essentialsModel'

/** Every live booking by date: its reference with Copy and its address. A tap on one shows it large. */
export function AllBookingsSheet({ views, onClose, onShow }: { views: ReadonlyArray<BookingView>; onClose: () => void; onShow: (v: BookingView) => void }) {
  return (
    <Modal isOpen onClose={onClose} title="Bookings and references" size="md">
      <Card noPadding>
        {views.map((v) => (
          <Row
            key={v.id}
            title={v.title}
            meta={
              <>
                <MetaText parts={[v.date ? formatDay(v.date) : 'No day yet', v.reference && <span className="select-text">Ref {v.reference}</span>]} />
                {v.place?.address && <span className="block select-text">{v.place.address}</span>}
              </>
            }
            chevron={false}
            aria-haspopup="dialog"
            onClick={() => onShow(v)}
            action={v.reference ? <CopyText text={v.reference} what={`reference for ${v.title}`} /> : undefined}
          />
        ))}
      </Card>
    </Modal>
  )
}
