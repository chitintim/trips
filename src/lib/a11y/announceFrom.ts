/**
 * Says a sentence to a screen reader without drawing anything. A live region has to be on the page before its words change, and one outside an open
 * sheet may be passed over, so there is one in whatever holds `from`: its sheet, else the page.
 */
export function announceFrom(from: Element, words: string): void {
  const host = from.closest('[role="dialog"]') ?? document.body
  let region = host.querySelector<HTMLElement>(':scope > [data-announcer]')
  if (!region) {
    region = document.createElement('div')
    region.setAttribute('data-announcer', '')
    region.setAttribute('aria-live', 'polite')
    region.className = 'sr-only'
    host.appendChild(region)
  }
  const said = region
  said.textContent = ''
  setTimeout(() => {
    said.textContent = words
  }, 100)
}
