import { MetaText } from '../../../components/ui/MetaText'

/** The words that say a to-do is late, wherever they stand in its second line. */
const LATE = /^(was due\b|overdue\b|deadline passed\b)/i

/**
 * A to-do's second line with the words for late marked: red on your own, and only on those words; on an "Everyone" to-do or somebody else's, the
 * quieter ink in medium weight (142 section 6.1 row 5). Red means you, now.
 */
export function LateMeta({ text, own }: { text: string; own: boolean }) {
  const parts = text.split('·').map((p) => p.trim())
  return (
    <MetaText
      parts={parts.map((p) =>
        LATE.test(p) ? (
          <span data-late="" className={own ? 'text-[var(--text-danger)]' : 'font-medium text-[var(--text-secondary)]'}>
            {p}
          </span>
        ) : (
          p
        )
      )}
    />
  )
}
