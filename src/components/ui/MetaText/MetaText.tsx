import { Fragment, type ReactNode } from 'react'

/**
 * A second line made of parts joined by " · " (empty parts are dropped). A line breaks between parts, and no line starts or
 * ends with a dot: each part carries its dot in the room to its left, and for the first part on a line that room is outside
 * the box, so it is cut off. A part longer than a whole line wraps inside itself.
 */
export function MetaText({ text, parts: given }: { text?: string; parts?: ReadonlyArray<ReactNode> }) {
  // Parts of their own colour or weight are handed over as they are; plain words are split at their dots.
  const parts: ReactNode[] = (given ?? (text ?? '').split('·').map((p) => p.trim())).filter(Boolean)
  if (parts.length < 2) return <>{parts[0] ?? ''}</>
  return (
    <span className="block overflow-hidden">
      <span data-meta-parts="" className="-ml-4 flex flex-wrap">
        {parts.map((part, i) => (
          <Fragment key={i}>
            <span className="relative min-w-0 max-w-full pl-4">
              {i > 0 && (
                <span data-separator="" className="absolute left-0 top-0 w-4 whitespace-pre text-center">
                  {' · '}
                </span>
              )}
              {part}
            </span>
          </Fragment>
        ))}
      </span>
    </span>
  )
}
