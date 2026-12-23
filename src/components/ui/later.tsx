/**
 * Screens and sheets whose code is fetched when they are first needed (or once the page is idle), so that opening a trip does not pay for them.
 * Once fetched they are drawn at once, with no skeleton in between.
 */
import { Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { lazyWithRetry } from '../../lib/lazyWithRetry'
import { ErrorBoundary } from '../ErrorBoundary'
import { Modal, type ModalProps } from './Modal'
import { Skeleton } from './Skeleton'

export type Later<P> = ((props: P) => ReactNode) & {
  /** Fetches the code ahead of need. Never fails: the screen itself says so if it cannot be fetched later. */
  preload: () => Promise<void>
}

function loader<P extends object>(importer: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | null = null
  const load = () => importer().then((c) => ((loaded = c), { default: c }))
  return {
    Fetched: lazyWithRetry(load) as unknown as ComponentType<P>,
    ready: () => loaded,
    preload: () => load().then(() => {}, () => {}),
  }
}

/** A part of the page (a tab): rows of skeleton while its code comes. A fetch that fails reaches the screen's own error boundary. */
export function laterPart<P extends object>(importer: () => Promise<ComponentType<P>>, lines = 5): Later<P> {
  const { Fetched, ready, preload } = loader(importer)
  function Part(props: P) {
    // Chosen once per mount: swapping later would mount the screen a second time.
    const [C] = useState(() => ready() ?? Fetched)
    return (
      <Suspense fallback={<Skeleton variant="list" lines={lines} />}>
        <C {...props} />
      </Suspense>
    )
  }
  return Object.assign(Part, { preload })
}

interface SheetProps {
  isOpen?: boolean
  onClose: () => void
}

/** The sheet is mounted closed and opened in the next step, as it is when its code is part of the page. */
function ThenOpen<P extends SheetProps>({ C, props }: { C: ComponentType<P>; props: P }) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return <C {...props} isOpen={mounted && props.isOpen !== false} />
}

/** A sheet: nothing until it is first opened; a sheet of its title and size while its code comes; then it stays mounted, as before. */
export function laterSheet<P extends SheetProps>(
  importer: () => Promise<ComponentType<P>>,
  frame: { title: string; size?: ModalProps['size'] },
): Later<P> {
  const { Fetched, ready, preload } = loader(importer)
  function Sheet(props: P) {
    const open = props.isOpen !== false
    // Whether the caller keeps it mounted while closed (and opens it later), or mounts it already open.
    const [keptClosed] = useState(!open)
    const [used, setUsed] = useState(open)
    if (open && !used) setUsed(true)
    // Chosen at the first opening, not when the page mounted this: by then the code is usually here and no skeleton is needed.
    const [picked, setPicked] = useState<{ C: ComponentType<P> | null } | null>(() => (open ? { C: ready() } : null))
    if (open && !picked) setPicked({ C: ready() })
    if (!used || !picked) return null
    const Component = picked.C ?? Fetched
    const inSheet = (children: ReactNode, placeholder = false) =>
      open ? (
        <Modal isOpen onClose={props.onClose} placeholder={placeholder} {...frame}>
          {children}
        </Modal>
      ) : null
    return (
      <ErrorBoundary label={frame.title} resetKey={String(open)} frame={(fallback) => inSheet(fallback)}>
        <Suspense fallback={inSheet(<Skeleton variant="list" lines={4} />, true)}>
          {keptClosed && picked.C ? <ThenOpen C={Component} props={props} /> : <Component {...props} />}
        </Suspense>
      </ErrorBoundary>
    )
  }
  return Object.assign(Sheet, { preload })
}

/** Fetches, one after another, once the browser has nothing else to do. Nothing is fetched offline or when data saving is on. */
export function preloadWhenIdle(parts: Array<{ preload: () => Promise<void> }>, delayMs = 2000): () => void {
  let stopped = false
  let idle: number | undefined
  const run = async () => {
    const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
    for (const part of parts) {
      if (stopped || saving || !navigator.onLine) return
      await part.preload()
    }
  }
  const timer = setTimeout(() => {
    if (window.requestIdleCallback) idle = window.requestIdleCallback(() => void run(), { timeout: 2000 })
    else void run()
  }, delayMs)
  return () => {
    stopped = true
    clearTimeout(timer)
    if (idle !== undefined) window.cancelIdleCallback?.(idle)
  }
}
