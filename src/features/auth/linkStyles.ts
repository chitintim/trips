export { OUTLINED_LINK } from '../../components/ui/Button/linkStyles'

/** A link inside a sentence: the sentence's own size and line, no box of its own. */
export const INLINE_LINK =
  'font-medium text-[var(--text-action)] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]'

/** A link on a line of its own, at full target height. */
export const PLAIN_LINK =
  'inline-flex min-h-11 items-center justify-center text-body font-medium text-[var(--text-action)] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]'
