import { useCallback, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../../../components/ui'

/**
 * The markup of some of the app's icons, for places that take a string of HTML (Leaflet's markers). The icons are drawn once, out of sight, and read
 * back. Render `templates` somewhere; `markup` is null until it has been.
 */
export function useIconMarkup(names: readonly IconName[]): { templates: ReactNode; markup: Record<string, string> | null } {
  const [markup, setMarkup] = useState<Record<string, string> | null>(null)
  const read = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return
    setMarkup(Object.fromEntries(Array.from(node.children, (child) => [(child as HTMLElement).dataset.icon ?? '', child.innerHTML])))
  }, [])
  const templates = (
    <span ref={read} hidden>
      {names.map((name) => (
        <span key={name} data-icon={name}>
          <Icon name={name} size={20} />
        </span>
      ))}
    </span>
  )
  return { templates, markup }
}
