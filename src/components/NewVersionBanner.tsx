import { useEffect, useState } from 'react'
import { Banner, Button } from './ui'
import { useSheetOpen } from './ui/Modal/useSheetOpen'
import { applyUpdateAndReload, checkForServiceWorkerUpdate } from '../lib/appUpdate'
import { APP_BUILD, createVersionWatcher, fetchDeployedBuild } from '../lib/appVersion'

/**
 * "A new version is available — Reload". Shown when the deployed build (version.json) differs from the one running.
 * Dismissible, but it comes back the next time a check (every 30 minutes, or on returning to the tab) still finds a newer build.
 * When a newer build is seen it also asks the browser to look for a new service worker (src/lib/appUpdate.ts). Reload refreshes the
 * page document past the HTTP cache, activates a waiting worker, then reloads once. It never reloads by itself, so nothing typed into a form is lost; the Reload button is the person's choice, and a form with unsaved
 * changes still gets the browser's own "Leave site?" question.
 */
export function NewVersionBanner() {
  const [visible, setVisible] = useState(false)
  const sheetOpen = useSheetOpen()

  useEffect(() => {
    const watcher = createVersionWatcher({
      running: APP_BUILD,
      check: () => fetchDeployedBuild({ baseUrl: import.meta.env.BASE_URL }),
      onNewer: () => {
        setVisible(true)
        void checkForServiceWorkerUpdate()
      },
    })
    const onVisibility = () => {
      if (document.visibilityState === 'visible') watcher.onFocus()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', watcher.onFocus)
    window.addEventListener('online', watcher.onFocus)
    watcher.start()
    void watcher.checkNow(true)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', watcher.onFocus)
      window.removeEventListener('online', watcher.onFocus)
      watcher.stop()
    }
  }, [])

  if (!visible || sheetOpen) return null
  return (
    <div className="fixed left-4 right-4 top-[calc(env(safe-area-inset-top)+8px)] z-toast rounded-card shadow-float md:left-auto md:w-96">
      <Banner
        role="status"
        action={
          <Button variant="secondary" size="sm" onClick={() => void applyUpdateAndReload()}>
            Reload
          </Button>
        }
        onDismiss={() => setVisible(false)}
      >
        A new version is available.
      </Banner>
    </div>
  )
}
