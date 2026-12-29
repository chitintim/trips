// Undo build only: removes what the offline build (cdd0d083) saved on this device. Safe on a device that never had it, and at every start.
// The sign-in, form drafts and expenses kept to send later (`trips.kept-expense.`) stay, as does the share inbox, which this build uses too.
const THEIR_KEYS = /^(trips-device-owner|trips-chat-asking|trips:(signup-flow|pay-return)|trips\.(seen|search\.recent|setup-hidden|expense\.currency|plan-view)[.:]|just-signed-out|join-refreshed-for|signed-out-notice)/

export async function clearSavedCopies(): Promise<void> {
  try { for (const store of [localStorage, sessionStorage]) for (const key of Object.keys(store)) if (THEIR_KEYS.test(key)) store.removeItem(key) } catch { /* storage blocked */ }
  try { indexedDB.deleteDatabase('trips-saved') } catch { /* unavailable */ }
  try { for (const name of await caches.keys()) if (name.startsWith('trips-app-') || name === 'trips-kept-files-v1') await caches.delete(name) } catch { /* unavailable */ }
}
