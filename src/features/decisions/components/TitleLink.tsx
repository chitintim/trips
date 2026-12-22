import { Icon } from '../../../components/ui'
import { externalHostLabel, safeExternalUrl } from '../../../lib/externalLink'
import { readableTitle } from '../../../lib/readableTitle'

/**
 * The link of a title that is only a web address, named by its host. Nothing for an ordinary title, or when `shownUrl` (a source link already drawn
 * beside it) is the same address.
 */
export function TitleLink({ title, shownUrl }: { title: string; shownUrl?: string | null }) {
  const { href, host } = readableTitle(title)
  if (!href || safeExternalUrl(shownUrl) === href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1 rounded-control text-meta font-medium text-[var(--text-action)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]"
    >
      <Icon name="external" size={20} />
      {host ?? externalHostLabel(href)}
    </a>
  )
}
