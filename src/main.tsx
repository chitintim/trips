import { fetchingAhead } from './lib/aheadOfNeed'
import './lib/zodNoEval'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './lib/queries/queryClient'
import { blockInstallBanner } from './lib/blockInstallBanner'
import { installRefreshOnReturn } from './lib/queries/refreshOnReturn'
import { ensureDraftOwnerTracking } from './lib/forms/useFormDraft'
import { registerShareTargetSw } from './lib/registerShareTargetSw'
import { reportError } from './lib/reportError'
import { rearmChunkReload, reloadForNewVersion } from './lib/chunkRecovery'
import { AuthProvider } from './hooks/AuthProvider'
import { shouldIgnoreGlobalError } from './lib/errors/globalErrors'
import './index.css'
import App from './App.tsx'

// Clickjacking guard. A <meta> Content-Security-Policy cannot carry frame-ancestors, so if this page is framed by another site, break out of
// the frame (or, when the browser refuses that, hide the page).
if (window.top && window.top !== window.self) {
  try {
    window.top.location.href = window.self.location.href
  } catch {
    document.documentElement.style.display = 'none'
  }
}

registerShareTargetSw()

// Whose half-typed forms these are, asked at once: the first form opened after a reload must find its draft. It used to be asked by whichever
// form hook happened to mount first, which was a sheet drawn closed on the trip page.
ensureDraftOwnerTracking()

// Errors nobody caught used to die in a person's console. Report them (deduped and capped by reportError), so they can be read later.
window.addEventListener('error', (event) => {
  // A script/stylesheet that failed to load is index.html's self-heal job, not a crash.
  if (event.target && event.target !== window) return
  if (shouldIgnoreGlobalError(event.message)) return
  reportError(event.error ?? event.message, 'window-error')
})
window.addEventListener('unhandledrejection', (event) => {
  const reason: unknown = event.reason
  if (shouldIgnoreGlobalError(reason instanceof Error ? reason.message : String(reason))) return
  reportError(reason, 'unhandled-rejection')
})

// A deploy replaces dist/, so a tab left open across one can ask for a chunk that no longer exists; Vite surfaces that as `vite:preloadError`.
// Reload to pick up the new page, but only if the server answers: offline, the screen's ErrorBoundary says so instead (lib/chunkRecovery.ts).
window.addEventListener('vite:preloadError', (event) => {
  reportError((event as { payload?: unknown }).payload ?? event, 'preload-error')
  // Not prevented: the import still rejects. But a fetch nobody asked for refreshes nothing (lib/aheadOfNeed.ts).
  if (!fetchingAhead()) void reloadForNewVersion()
})
// A minute after the page started, let both self-heals re-arm, so a later deploy still heals.
setTimeout(rearmChunkReload, 60_000)

// Fresh data when a tab or the phone app comes back, and when another tab saved something (see refreshOnReturn.ts).
installRefreshOnReturn(queryClient)
blockInstallBanner()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
)
