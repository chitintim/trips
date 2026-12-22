import { Icon } from '../../../components/ui'
import { categoryIcon, categoryLabel } from '../lib/categoryStyle'

export function CategoryIcon({ category, className = '' }: { category: string | null | undefined; className?: string }) {
  return <Icon name={categoryIcon(category)} label={categoryLabel(category)} className={className} />
}
