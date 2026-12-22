import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './lib/queries/queryClient'
import { installRefreshOnReturn } from './lib/queries/refreshOnReturn'
import { registerShareTargetSw } from './lib/registerShareTargetSw'
import { reportError } from './lib/reportError'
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

// GitHub Pages deploys atomically replace dist/, so a tab left open across
// a redeploy can request a lazy chunk whose hashed filename no longer
// exists -- the SPA 404 fallback answers with HTML, which Vite surfaces as
// `vite:preloadError` on the dynamic import. A reload picks up the current
// index.html and its (now-matching) chunk hashes. Guard with a sessionStorage
// flag so a deploy that's still broken after the reload (mid-rollout, CDN
// lag) can't bounce the tab in a loop -- the flag re-arms 60s later so a
// tab kept open across a LATER, unrelated redeploy still self-heals once.
const CHUNK_RELOAD_KEY = 'chunk-reload-attempted'
window.addEventListener('vite:preloadError', (event) => {
  // Report before reloading -- reportError is fire-and-forget, but the
  // reload below tears down the page immediately after, so this must not
  // await anything.
  reportError((event as { payload?: unknown }).payload ?? event, 'preload-error')
  if (sessionStorage.getItem(CHUNK_RELOAD_KEY)) return
  sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
  window.location.reload()
})
setTimeout(() => sessionStorage.removeItem(CHUNK_RELOAD_KEY), 60_000)
// The page started: let index.html's own self-heal (one refresh per two minutes) re-arm for a later deploy.
setTimeout(() => { try { sessionStorage.removeItem('bundle-heal-at') } catch { /* storage blocked */ } }, 30_000)

// Fresh data when a tab or the phone app comes back, and when another tab saved something (see refreshOnReturn.ts).
installRefreshOnReturn(queryClient)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
)
