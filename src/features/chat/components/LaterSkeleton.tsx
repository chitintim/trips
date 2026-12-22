import { useEffect, useState } from 'react'
import { Skeleton } from '../../../components/ui'

/** The chat's loading rows, drawn only when the wait is longer than a blink (300ms): a quick answer shows no flash of grey. */
export function LaterSkeleton() {
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 300)
    return () => clearTimeout(timer)
  }, [])
  return late ? <Skeleton variant="list" lines={4} /> : null
}
