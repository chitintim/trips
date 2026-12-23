import { Modal } from '../../../components/ui'
import { CopyText } from '../../../components/ui/CopyText'
import { googleMapsDirectionsUrl } from '../../places/components/PlaceChip'
import { BookingFileLink } from './BookingFileLink'
import type { ShowThing } from '../lib/showThing'

/** Black on white in both themes, so a driver can read it in daylight and in a dark car alike. The tokens are set for this sheet only. */
const BLACK_ON_WHITE = [
  '[color-scheme:light]',
  '[--surface-sheet:white] [--surface-sunken:white]',
  '[--text-primary:black] [--text-secondary:black] [--text-muted:black]',
  '[--text-action:#0e635d] [--action:#11706a] [--action-soft:#e2f1ee] [--on-action:white]', // design-ok: the light theme's values, in both themes
  '[--border-subtle:#e4e0d8] [--border-default:#cfc8bc] [--border-control:#857c6f]', // design-ok: the light theme's values, in both themes
].join(' ')

function Big({ label, text, what }: { label: string; text: string; what: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-meta">{label}</p>
        <CopyText text={text} what={what} />
      </div>
      <p className="select-text break-words text-title">{text}</p>
    </div>
  )
}

/** "Show this at the door": the name, the address and the reference, large. Drawn from what is already on the phone. */
export function ShowSheet({ tripId, thing, onClose }: { tripId: string; thing: ShowThing; onClose: () => void }) {
  const findable = thing.place ?? (thing.where || thing.address ? { name: thing.where ?? thing.name, lat: null, lng: null, google_place_url: null, google_maps_link: null } : null)
  return (
    <Modal isOpen onClose={onClose} title="Show this at the door" size="md" className={BLACK_ON_WHITE}>
      <div className="select-text space-y-4 text-[var(--text-primary)]">
        <p className="break-words text-title">{thing.name}</p>
        {thing.address && <Big label="Address" text={thing.address} what="address" />}
        {thing.reference && <Big label="Reference" text={thing.reference} what="reference" />}
        {findable && (
          <a
            className="inline-flex min-h-11 items-center rounded-control text-body font-semibold text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
            href={googleMapsDirectionsUrl(findable)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Directions
          </a>
        )}
        {(thing.when || thing.who) && (
          <div className="text-body">
            {thing.when && <p>{thing.when}</p>}
            {thing.who && <p>{thing.who}</p>}
          </div>
        )}
        <BookingFileLink tripId={tripId} file={thing.file} link={thing.link} />
      </div>
    </Modal>
  )
}
