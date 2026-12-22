/**
 * The app never asks anyone to install it. Chrome on Android shows its own "Add to Home screen" bar unless the page
 * cancels `beforeinstallprompt`; installing from the browser's menu still works.
 */
export function blockInstallBanner(): void {
  window.addEventListener('beforeinstallprompt', (e) => e.preventDefault())
}
