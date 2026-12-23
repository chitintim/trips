import { Suspense, useCallback, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { lazyWithRetry } from '../../../lib/lazyWithRetry'
import { useDismissAnnouncement, useVisibleAnnouncements } from '../lib/useAnnouncements'
import { selectVisibleAnnouncement } from '../lib/visibility'
import { ErrorBoundary } from '../../../components/ErrorBoundary'

const AnnouncementPopup = lazyWithRetry(() => import('./AnnouncementPopup').then((m) => ({ default: m.AnnouncementPopup })))

/**
 * Site-wide one-time announcement popup, mounted once at the app shell
 * (App.tsx) so it appears on the dashboard and trip pages alike. Shows at
 * most ONE announcement per app load; closing it (button, backdrop, Escape,
 * or the 10s auto-close countdown) records a dismissal row so it never
 * renders again for this user on any device. Never blocks the app: while
 * loading or on fetch errors it renders nothing, and a failed dismissal
 * insert still hides the announcement for the session
 * (useDismissAnnouncement is optimistic with no rollback).
 */
export function AnnouncementGate() {
  const { user } = useAuth()
  const { data } = useVisibleAnnouncements(user?.id)
  const dismiss = useDismissAnnouncement(user?.id)
  // One popup per app load: after a dismissal, the next undismissed
  // announcement (if any) waits for the next load instead of stacking.
  const [doneThisLoad, setDoneThisLoad] = useState(false)

  const announcement = data && !doneThisLoad ? selectVisibleAnnouncement(data.announcements, data.dismissedIds) : null
  const announcementId = announcement?.id
  const { mutate: dismissMutate } = dismiss
  const handleDismiss = useCallback(() => {
    if (!announcementId) return
    setDoneThisLoad(true)
    dismissMutate(announcementId)
  }, [announcementId, dismissMutate])

  if (!user || !announcement) return null

  return (
    // The popup's code missing (no signal) is no reason to lose the page.
    <ErrorBoundary label="the announcement" frame={() => null}>
      <Suspense fallback={null}>
        <AnnouncementPopup key={announcement.id} title={announcement.title} body={announcement.body_md} onDismiss={handleDismiss} />
      </Suspense>
    </ErrorBoundary>
  )
}
