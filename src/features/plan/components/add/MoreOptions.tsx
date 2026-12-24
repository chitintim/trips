import type { ReactNode } from 'react'
import { Disclosure } from '../../../../components/ui'

/** Progressive disclosure: everything past the minimum fields sits behind "More options". */
export function MoreOptions({ children, defaultOpen = false }: { children: ReactNode; defaultOpen?: boolean }) {
  return (
    <div className="-mx-[16px]">
      <Disclosure title="More options" defaultOpen={defaultOpen}>
        <div className="space-y-4 px-4 pb-1">{children}</div>
      </Disclosure>
    </div>
  )
}
