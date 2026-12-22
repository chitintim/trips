/** What the capture does so that a picture can be judged. The functions run inside the page and must be self-contained. */

/** The live address: the app prints its own, which in a picture run is localhost. */
export const LIVE_HOST = 'trips.fontem.ai'

/** In the pictures only: every address of this run reads as the live one. */
export function showLiveHost(live: string) {
  const local = window.location.host
  const swap = (s: string) => s.split(`http://${local}`).join(`https://${live}`).split(local).join(live)
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent!.includes(local)) n.textContent = swap(n.textContent!)
  for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) if (field.value.includes(local)) field.value = swap(field.value)
}

/** What in view would be an empty patch in a picture: an image or map tile with nothing to show, or a loading block that still pulses. */
export function emptyPictures(): string[] {
  const inView = (r: DOMRect) => r.bottom >= 0 && r.right >= 0 && r.top <= window.innerHeight && r.left <= window.innerWidth
  const out: string[] = []
  for (const el of document.querySelectorAll<HTMLElement>('img, .leaflet-tile')) {
    // Not drawn at all (the other layout's copy, say) is not an empty patch.
    if (!el.checkVisibility()) continue
    const r = el.getBoundingClientRect()
    if (!inView(r)) continue
    let opacity = 1
    for (let n: Element | null = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity)
    const why = opacity === 0 ? 'opacity 0' : r.width < 1 || r.height < 1 ? 'no size' : el instanceof HTMLImageElement && (!el.complete || el.naturalWidth === 0) ? 'nothing loaded' : null
    if (why) out.push(`${el.classList.contains('leaflet-tile') ? 'map tile' : `image "${el.getAttribute('alt') ?? ''}"`}: ${why}`)
  }
  for (const el of document.querySelectorAll('.animate-pulse, [data-skeleton], [role="status"][aria-label="Loading"]')) {
    if (el.checkVisibility() && inView(el.getBoundingClientRect())) out.push('still pulsing')
  }
  return out
}

/** How far the top sheet's contents run past what it shows, or null with no sheet. */
export function sheetOverflowNow(): number | null {
  const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
  if (!d) return null
  return Math.max(0, ...[d, ...d.querySelectorAll<HTMLElement>('*')].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollHeight - el.clientHeight))
}

export const sheetOverflow = (page: { evaluate: (f: typeof sheetOverflowNow) => Promise<number | null> }) => page.evaluate(sheetOverflowNow)

/** Every scrolling part of the top sheet to its end, or back to its start. */
export function scrollSheet(end: boolean) {
  const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
  if (!d) return
  for (const el of [d, ...d.querySelectorAll<HTMLElement>('*')]) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = end ? el.scrollHeight : 0
}

/** How many pixels of a sheet underneath show above the top one: 0 when the top sheet is all there is to see. */
export function sheetBehind(): number {
  // The dialog is the whole backdrop; the sheet itself is two boxes down.
  const sheets = [...document.querySelectorAll('[role="dialog"]')].map((d) => d.firstElementChild?.firstElementChild).filter((el): el is Element => !!el)
  const top = sheets.pop()
  if (!top) return 0
  const edge = top.getBoundingClientRect().top
  const shown = sheets.filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
  return Math.max(0, ...shown.map((el) => Math.round(edge - el.getBoundingClientRect().top)))
}
