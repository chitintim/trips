import { useEffect } from 'react'
import { applyUpdateAndReload } from '../../../lib/appUpdate'
import { APP_BUILD, fetchDeployedBuild, isNewerBuild } from '../../../lib/appVersion'

const KEY = 'join-refreshed-for'

/**
 * An invitation link opened in a cached, older copy of the app may not be understood by the database any more. There is nothing typed on the
 * join page to lose, so refresh it, once per newer build (never when that cannot be noted, so it cannot loop).
 */
export function useRefreshIfStale() {
  useEffect(() => {
    if (APP_BUILD === 'dev') return
    let cancelled = false
    void fetchDeployedBuild({ baseUrl: import.meta.env.BASE_URL }).then((deployed) => {
      if (cancelled || !isNewerBuild(APP_BUILD, deployed)) return
      try {
        if (sessionStorage.getItem(KEY) === deployed) return
        sessionStorage.setItem(KEY, deployed as string)
      } catch {
        return
      }
      void applyUpdateAndReload()
    })
    return () => {
      cancelled = true
    }
  }, [])
}
