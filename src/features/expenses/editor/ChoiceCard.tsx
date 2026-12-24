import { DISABLED_LOOK } from '../../../components/ui/blocked'

/** One answer that acts at once: what will be in the box, and under it when that is the right one. No radio, no selected state. */
export function ChoiceCard({ title, note, onClick, disabled, unavailable, id }: { title: string; note: string; onClick: () => void; disabled?: boolean; unavailable?: boolean; id?: string }) {
  return (
    <button
      type="button"
      id={id}
      onClick={() => !unavailable && onClick()}
      disabled={disabled}
      aria-disabled={unavailable ? true : undefined}
      className={`block min-h-14 w-full rounded-card border border-[var(--border-control)] bg-[var(--surface-raised)] px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)] aria-disabled:cursor-not-allowed ${DISABLED_LOOK}`}
    >
      <span className="block break-words text-body font-semibold tabular-nums text-[var(--text-primary)]">{title}</span>{' '}
      <span className="block break-words text-meta text-[var(--text-secondary)]">{note}</span>
    </button>
  )
}
