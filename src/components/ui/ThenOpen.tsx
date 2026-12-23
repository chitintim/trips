import { useEffect, useState, type ComponentType } from 'react'

export interface SheetProps {
  isOpen?: boolean
  onClose: () => void
}

/** The sheet is mounted closed and opened in the next step, as it is when its code is part of the page. */
export function ThenOpen<P extends SheetProps>({ C, props }: { C: ComponentType<P>; props: P }) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return <C {...props} isOpen={mounted && props.isOpen !== false} />
}
