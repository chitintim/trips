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

/**
 * The words a person can read in the window as it is now: each word whose middle is inside the window and has nothing drawn over it (a bar, another
 * sheet), and what is typed into the boxes in view. Words hidden below a fold, or behind the bottom bar, are not in it.
 */
export function wordsInWindow(): string {
  const W = window.innerWidth
  const H = window.innerHeight
  // A control that takes no taps (`pointer-events: none`) is looked through by elementFromPoint: give it its taps back while looking.
  const seeThrough: HTMLElement[] = []
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    if (getComputedStyle(el).pointerEvents === 'none' && el.textContent?.trim() && !el.closest('[data-sonner-toaster]')) {
      seeThrough.push(el)
      el.dataset.wasPointer = el.style.pointerEvents
      el.style.pointerEvents = 'auto'
    }
  }
  const clear = (el: Element, box: DOMRect) => {
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    if (box.width < 1 || box.height < 1 || x < 0 || y < 0 || x > W || y > H) return false
    // Down the pile at that point. A control stretched over a title paints nothing, so it hides nothing; a bar or a sheet does.
    for (const on of document.elementsFromPoint(x, y)) {
      if (el.contains(on) || on.contains(el)) return true
      const s = getComputedStyle(on)
      const paints = s.backgroundImage !== 'none' || !/rgba\(.*, 0\)|transparent/.test(s.backgroundColor) || /^(IMG|SVG|CANVAS|VIDEO|INPUT|TEXTAREA|SELECT)$/i.test(on.tagName) || [...on.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      if (paints) return false
    }
    return false
  }
  const out: string[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    const text = n.textContent ?? ''
    // Words for a screen reader only are in a box of one pixel. (A skip link shown on focus keeps the class and gets a real box.)
    const hidden = el?.closest('.sr-only')
    if (!el || !text.trim() || el.closest('script, style') || (hidden && hidden.getBoundingClientRect().width <= 1) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const seen: string[] = []
    for (const m of text.matchAll(/\S+/g)) {
      range.setStart(n, m.index)
      range.setEnd(n, m.index + m[0].length)
      const box = range.getClientRects()[0]
      if (box && clear(el, box as DOMRect)) seen.push(m[0])
    }
    if (seen.length) out.push(seen.join(' '))
  }
  for (const box of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input:not([type="hidden"]), textarea, select')) {
    if (box.value && clear(box, box.getBoundingClientRect())) out.push(box.value)
  }
  for (const el of seeThrough) {
    el.style.pointerEvents = el.dataset.wasPointer ?? ''
    delete el.dataset.wasPointer
  }
  return out.join(' ').replace(/[\s\u00a0]+/g, ' ')
}

/** A sentence is often written in several pieces ("≈", "£92.00"), so spaces are not compared. */
const tight = (s: string) => s.replace(/[\s\u00a0]+/g, '').replace(/’/g, "'").toLowerCase()
export const holds = (text: string, word: string | RegExp) => (typeof word === 'string' ? tight(text).includes(tight(word)) : word.test(text.replace(/’/g, "'")))

/** Brings the smallest element that says these words to the middle of the window (and of its sheet). False when nothing says them. */
export function bringIntoView([source, flags, plain]: [string | null, string, string | null]): boolean {
  const flat = (s: string) => s.replace(/[\s\u00a0]+/g, ' ').replace(/’/g, "'")
  const test = source === null ? (s: string) => flat(s).toLowerCase().includes(flat(plain!).toLowerCase()) : (s: string) => new RegExp(source, flags).test(flat(s))
  const top = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() ?? document.body
  for (const root of [top, document.body]) {
    const all = [...root.querySelectorAll<HTMLElement>('*')].filter((el) => !el.closest('.sr-only') && el.checkVisibility() && test((el as HTMLInputElement).value || el.textContent || ''))
    const smallest = all.find((el) => !all.some((other) => other !== el && el.contains(other)))
    if (smallest) {
      smallest.scrollIntoView({ block: 'center' })
      // Words at the end of a long paragraph: bring the words themselves to the middle, not the paragraph.
      if (smallest.getBoundingClientRect().height > window.innerHeight / 3) {
        const range = document.createRange()
        const nodes = document.createTreeWalker(smallest, NodeFilter.SHOW_TEXT)
        let said = ''
        for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
          said += n.textContent
          if (!test(said)) continue
          range.selectNodeContents(n)
          const box = [...range.getClientRects()].pop()
          let scroller: HTMLElement | null = smallest
          while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement
          if (box) (scroller ?? window).scrollBy(0, box.top - window.innerHeight / 2)
          break
        }
      }
      return true
    }
  }
  return false
}

/** The page at its top and every part of the top sheet at its start: the screen as it opens. */
export function atRest() {
  window.scrollTo(0, 0)
  const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
  for (const el of d ? [d, ...d.querySelectorAll<HTMLElement>('*')] : []) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = 0
}

/** For a picture of the whole page: the bottom bar and pinned headers would be drawn across its middle, so they are hidden. `false` puts them back. */
export function hidePinned(hide: boolean) {
  for (const el of document.querySelectorAll<HTMLElement>('[data-hidden-for-full]')) {
    el.style.visibility = el.dataset.hiddenForFull ?? ''
    delete el.dataset.hiddenForFull
  }
  if (!hide) return
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    const position = getComputedStyle(el).position
    if ((position !== 'fixed' && position !== 'sticky') || el.closest('[role="dialog"], [data-sonner-toaster]')) continue
    el.dataset.hiddenForFull = el.style.visibility
    el.style.visibility = 'hidden'
  }
}
