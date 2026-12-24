import type { ComponentProps } from 'react'
import { PriceTag } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'

/** A price with the line under it drawn part by part, so that no line starts or ends with a dot. */
export function PriceByParts({ price, size, className = '' }: { price: NonNullable<ComponentProps<typeof PriceTag>['price']>; size?: ComponentProps<typeof PriceTag>['size']; className?: string }) {
  if (!price.basisLine) return <PriceTag price={price} size={size} className={className} />
  return (
    <span className={`flex min-w-0 flex-col ${className}`}>
      <PriceTag price={{ ...price, basisLine: '' }} size={size} />
      <span className="text-meta text-[var(--text-secondary)]">
        <MetaText text={price.basisLine} />
      </span>
    </span>
  )
}
