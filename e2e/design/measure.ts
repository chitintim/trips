/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed page data */
/**
 * Runs inside the page: describes a screen in numbers for reviewers who cannot see it. Must be self-contained.
 *
 * The rules are those of 352475b (filled buttons apart: see filledSweep below), with four exclusions, each because the thing counted is not a fault of ours. What an exclusion takes out is kept in
 * `original` (the numbers without any) and counted in `excluded`, so check.mjs can say how much each one removed and `--original` can run without them.
 *
 *  1. Avatar discs (--disc) are left out of the app's colours: the colour is the person's own choice, mixed. The target always said "without avatars".
 *  2. Shadows with no offset and no blur are rings (a disc's separator, a focus or chosen outline): an outline, not depth.
 *  3. The map library's own corners and its pair of zoom buttons: not ours to draw.
 *  4. Crowding counts a pair only if a person can tap both at once (`tappablePair`), judged where the screen is now and again with each of the two
 *     scrolled to the middle of the view, so that what waits below a fold is judged too. In each of those states:
 *       a. a target is measured by its visible part: inside every box that cuts it off, inside the window, and not under a pinned bar;
 *       b. it counts only if a tap at the centre of that part reaches it (elementFromPoint; a tick box's label counts). What is under a bar, a sheet's
 *          footer or header, or another layer cannot be tapped;
 *       c. two parts of one compound control (one tab list, one radio group, one run of chips) are one control, however its lines fall.
 *     Nothing else is forgiven: two different controls that can both be tapped and whose visible parts are under 8px apart are a pair.
 *     Because a page can rest at any scroll position, a control in a pinned bar must also stand 8px in from the edge that content passes under
 *     (`barCrowding`): otherwise there is a position where the two crowd each other that no single picture shows.
 */
export function measure() {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const colourCache = new Map<string, string | null>()
  const hex = (colour: string): string | null => {
    if (colourCache.has(colour)) return colourCache.get(colour)!
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = colour
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    const h = (n: number) => n.toString(16).padStart(2, '0')
    const out = a === 0 ? null : `#${h(r)}${h(g)}${h(b)}${a < 255 ? ` @${Math.round((a / 255) * 100)}%` : ''}`
    colourCache.set(colour, out)
    return out
  }
  const bump = (m: Record<string, number>, k: string) => void (m[k] = (m[k] ?? 0) + 1)
  const round = (n: number) => Math.round(n * 10) / 10

  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].filter((d) => d.getBoundingClientRect().height > 0)
  const dialog = dialogs[dialogs.length - 1] ?? null
  const root: HTMLElement = dialog ?? document.body
  const visible = (el: Element) => {
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (s.visibility !== 'visible' || s.display === 'none' || r.width < 2 || r.height < 2) return false
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (Number(getComputedStyle(n).opacity) === 0) return false
      if (n.classList.contains('sr-only')) return false
    }
    return true
  }
  const all = [root, ...root.querySelectorAll<HTMLElement>('*')].filter((el) => !el.closest('svg') || el.tagName.toLowerCase() === 'svg').filter((el) => !el.closest('.leaflet-pane')).filter(visible)
  const ownText = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(' ').trim()
  const label = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('placeholder') || el.getAttribute('title') || (el as HTMLInputElement).type || '').replace(/\s+/g, ' ').trim().slice(0, 80)

  // outline
  const outline: any[] = []
  for (const el of all) {
    const tag = el.tagName.toLowerCase()
    const role = el.getAttribute('role')
    if (/^h[1-6]$/.test(tag)) outline.push({ kind: 'heading', level: Number(tag[1]), text: el.innerText.trim(), top: Math.round(el.getBoundingClientRect().top + scrollY) })
    else if (['main', 'nav', 'header', 'footer', 'aside', 'section', 'form'].includes(tag) || ['dialog', 'region', 'navigation', 'main', 'banner', 'tablist', 'menu', 'alert', 'status'].includes(role ?? '')) {
      outline.push({ kind: 'landmark', tag, role, name: el.getAttribute('aria-label'), top: Math.round(el.getBoundingClientRect().top + scrollY), height: Math.round(el.getBoundingClientRect().height) })
    }
  }

  // text styles, colours, radii, borders, shadows
  const textStyles: Record<string, number> = {}
  const sizeWeight: Record<string, number> = {}
  const fontSizes = new Set<string>()
  const families = new Set<string>()
  const colours: Record<string, { text: number; background: number; border: number }> = {}
  const colour = (c: string | null, kind: 'text' | 'background' | 'border') => {
    if (!c) return
    ;(colours[c] ??= { text: 0, background: 0, border: 0 })[kind]++
  }
  const radii: Record<string, number> = {}
  const radiiOriginal: Record<string, number> = {}
  const excluded = { discColourElements: 0, rings: 0, mapCorners: 0, zoomPairs: 0, hiddenPairs: 0 }
  const borders: Record<string, number> = {}
  const shadows: Record<string, number> = {}
  const shadowsOriginal: Record<string, number> = {}
  for (const el of all) {
    const s = getComputedStyle(el)
    const text = ownText(el) || (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) ? (el as HTMLInputElement).value || el.getAttribute('placeholder') || '' : '')
    if (text) {
      const family = s.fontFamily.split(',')[0].replace(/["']/g, '')
      const c = hex(s.color)
      bump(textStyles, `${family} | ${s.fontSize} | ${s.fontWeight} | lh ${s.lineHeight} | ${c}`)
      bump(sizeWeight, `${s.fontSize} / ${s.fontWeight}`)
      fontSizes.add(s.fontSize)
      families.add(family)
      colour(c, 'text')
    }
    colour(hex(s.backgroundColor), 'background')
    if (s.borderTopLeftRadius !== '0px') {
      bump(radiiOriginal, s.borderTopLeftRadius)
      if (el.closest('.leaflet-container')) excluded.mapCorners++
      else bump(radii, s.borderTopLeftRadius)
    }
    const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).filter((k) => parseFloat((s as any)[`border${k}Width`]) > 0 && (s as any)[`border${k}Style`] !== 'none' && hex((s as any)[`border${k}Color`]))
    if (sides.length) {
      const k = sides[0]
      const c = hex((s as any)[`border${k}Color`])
      bump(borders, `${(s as any)[`border${k}Width`]} ${(s as any)[`border${k}Style`]} ${c} (${sides.length === 4 ? 'all sides' : sides.join('+').toLowerCase()})`)
      colour(c, 'border')
    }
    // Tailwind writes unused ring/shadow layers as transparent zero shadows: drop them.
    if (s.boxShadow !== 'none') {
      const real = s.boxShadow.split(/,(?![^(]*\))/).map((x) => x.trim()).filter((x) => !/^(rgba\(0, 0, 0, 0\)|transparent)/.test(x) && !/(rgba\(0, 0, 0, 0\)) 0px 0px 0px 0px/.test(x))
      const depth = real.filter((x) => !/ 0px 0px 0px -?[\d.]+px( inset)?$/.test(x))
      if (real.length) bump(shadowsOriginal, real.join(', '))
      if (depth.length) bump(shadows, depth.join(', '))
      if (depth.length < real.length) excluded.rings++
    }
  }

  // spacing on the top three levels of layout containers (single-child wrappers do not count as a level)
  const spacing: Record<string, Record<string, number>> = { padding: {}, margin: {}, gap: {} }
  const walk = (el: Element, level: number) => {
    const kids = [...el.children].filter((k) => visible(k))
    const isContainer = kids.length >= 2
    if (level <= 3) {
      const s = getComputedStyle(el)
      for (const v of [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft]) if (parseFloat(v)) bump(spacing.padding, v)
      // Auto margins compute to whatever is left over, which is not a spacing choice.
      const auto = (side: string) => ['m', side === 't' || side === 'b' ? 'my' : 'mx', `m${side}`].some((c) => el.classList.contains(`${c}-auto`))
      for (const [side, v] of [['t', s.marginTop], ['r', s.marginRight], ['b', s.marginBottom], ['l', s.marginLeft]]) if (parseFloat(v) && !auto(side)) bump(spacing.margin, v)
      if (/flex|grid/.test(s.display)) for (const v of [s.rowGap, s.columnGap]) if (parseFloat(v)) bump(spacing.gap, v)
    }
    const next = isContainer ? level + 1 : level
    if (next <= 3) kids.forEach((k) => walk(k, next))
  }
  walk(root, 1)

  // interactive elements and crowding
  const selector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"]'
  const targets = all.filter((el) => el.matches(selector) && !el.closest('.leaflet-control-attribution'))
  // A tick box or radio inside its own <label> is pressed by pressing the label, so the label is the target.
  const targetRect = (el: Element) => {
    const own = el.getBoundingClientRect()
    if (!el.matches('input[type="checkbox"], input[type="radio"]')) return own
    const lab = (el as HTMLInputElement).labels?.[0]?.getBoundingClientRect()
    return lab && lab.width * lab.height > own.width * own.height ? lab : own
  }
  const inSentence = (el: Element) =>
    el.tagName === 'A' && getComputedStyle(el).display === 'inline' && [...(el.parentElement?.childNodes ?? [])].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent ?? ''))
  const interactive = targets.map((el) => {
    const r = targetRect(el)
    return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), label: label(el), x: round(r.left), y: round(r.top + scrollY), w: round(r.width), h: round(r.height), disabled: (el as HTMLButtonElement).disabled || undefined, inSentence: inSentence(el) || undefined }
  })
  const pinned = (el: Element) => {
    for (let n: Element | null = el; n && n !== root; n = n.parentElement) if (/^(fixed|sticky)$/.test(getComputedStyle(n).position)) return n
    return null
  }
  // Pairs that are close on purpose: inside a list row or two list rows, and the parts of one bar or one segmented control, side by side.
  const together = (a: Element, b: Element) => {
    if (a.closest('[data-row]') && b.closest('[data-row]')) return true
    const group = 'nav, [data-bottom-nav], [role="tablist"], [role="radiogroup"]'
    const g = a.closest(group)
    return !!g && g === b.closest(group) && Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) <= 1
  }
  const pinnedBars = all.filter((el) => {
    const s = getComputedStyle(el)
    if (s.position !== 'fixed' && s.position !== 'sticky') return false
    const r = el.getBoundingClientRect()
    return r.width >= vw * 0.6 && r.height <= vh * 0.6
  })
  /** What can be seen of a target now (rule 4a), in window coordinates. */
  const seen = (el: Element) => {
    let { left, right, top, bottom } = targetRect(el)
    left = Math.max(left, 0)
    right = Math.min(right, vw)
    top = Math.max(top, 0)
    bottom = Math.min(bottom, vh)
    for (let n: Element | null = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n)
      const box = n.getBoundingClientRect()
      if (s.overflowX !== 'visible') {
        left = Math.max(left, box.left)
        right = Math.min(right, box.right)
      }
      if (s.overflowY !== 'visible') {
        top = Math.max(top, box.top)
        bottom = Math.min(bottom, box.bottom)
      }
    }
    if (!pinned(el)) {
      for (const bar of pinnedBars) {
        const b = bar.getBoundingClientRect()
        if (bar.contains(el) || b.right <= left || b.left >= right || b.bottom <= top || b.top >= bottom) continue
        if (b.top + b.height / 2 < vh / 2) top = Math.max(top, b.bottom)
        else bottom = Math.min(bottom, b.top)
      }
    }
    return { x: left, y: top, w: right - left, h: bottom - top }
  }
  /** Rule 4b. */
  const reached = (el: Element, part: { x: number; y: number; w: number; h: number }) => {
    if (part.w < 1 || part.h < 1) return false
    const at = document.elementFromPoint(part.x + part.w / 2, part.y + part.h / 2)
    return !!at && (el.contains(at) || [...((el as HTMLInputElement).labels ?? [])].some((l) => l.contains(at)))
  }
  const distance = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)))
  /** Rule 4c. */
  const compound = (a: Element, b: Element) => {
    const group = a.closest('[role="tablist"], [role="radiogroup"]')
    if (group && group.contains(b)) return true
    const chip = (el: Element) => el.matches('button[aria-pressed], [role="radio"]')
    return chip(a) && chip(b) && a.parentElement === b.parentElement
  }
  const scrollers = () => [...document.querySelectorAll<HTMLElement>('*')].filter((n) => n.scrollTop || n.scrollLeft).map((n) => [n, n.scrollTop, n.scrollLeft] as const)
  /** Rule 4: can both be tapped, under 8px apart, in some state a person can reach by scrolling? */
  const tappablePair = (a: Element, b: Element) => {
    if (compound(a, b)) return false
    const close = () => {
      const [pa, pb] = [seen(a), seen(b)]
      return reached(a, pa) && reached(b, pb) && distance(pa, pb) < 8
    }
    if (close()) return true
    const was = scrollers()
    const [sx, sy] = [window.scrollX, window.scrollY]
    let found = false
    for (const el of [a, b]) {
      if (found || pinned(el)) continue
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      found = close()
    }
    // Put everything back where it was.
    for (const n of document.querySelectorAll<HTMLElement>('*')) if (n.scrollTop || n.scrollLeft) n.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    for (const [n, top, left] of was) n.scrollTo({ top, left, behavior: 'instant' })
    window.scrollTo({ left: sx, top: sy, behavior: 'instant' })
    return found
  }
  const crowded: any[] = []
  const crowdedOriginal: any[] = []
  const crowdedTappable: any[] = []
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      if (targets[i].contains(targets[j]) || targets[j].contains(targets[i])) continue
      const a = interactive[i]
      const b = interactive[j]
      const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w))
      const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h))
      const gap = Math.hypot(dx, dy)
      // Content scrolled under a pinned bar is not crowding it (that is what behindBars looks at).
      const behind = dx === 0 && dy === 0 && pinned(targets[i]) !== pinned(targets[j])
      const raw = !behind && gap < 8 && !together(targets[i], targets[j])
      const pair = { a: a.label, b: b.label, gapPx: round(gap), overlapping: dx === 0 && dy === 0 }
      if (raw) crowdedOriginal.push(pair)
      // Two that are far apart on the page can still meet where one of them is pinned: that is barCrowding's to see.
      if (gap >= 8 && !pinned(targets[i]) && !pinned(targets[j])) continue
      if (together(targets[i], targets[j]) || !tappablePair(targets[i], targets[j])) {
        if (raw) excluded.hiddenPairs++
        continue
      }
      crowdedTappable.push(pair)
      if (targets[i].closest('.leaflet-control') && targets[j].closest('.leaflet-control')) excluded.zoomPairs++
      else crowded.push(pair)
    }
  }
  // Controls in a pinned bar that stand less than 8px in from the edge content passes under.
  const barCrowding: Array<{ label: string; gapPx: number }> = []
  for (const el of targets) {
    const bar = pinnedBars.find((n) => n.contains(el))
    const sheetBar = el.closest('[data-sheet-footer], [data-sheet-header]')
    const host = sheetBar ?? bar
    if (!host || el.closest('[data-toast], [role="status"]')) continue
    const h = host.getBoundingClientRect()
    const r = targetRect(el)
    const above = h.top + h.height / 2 < (dialog ? dialog.getBoundingClientRect().top + dialog.getBoundingClientRect().height / 2 : vh / 2)
    // From a sheet's header the scrolling body follows below; from its footer, above.
    // A sticky heading further down the page has not stuck yet: it is still a header, wherever it is now.
    const stuckAtTop = getComputedStyle(host).position === 'sticky' && getComputedStyle(host).bottom === 'auto'
    const headerLike = host.matches('[data-sheet-header]') || (!host.matches('[data-sheet-footer]') && (stuckAtTop || above))
    const gap = headerLike ? h.bottom - r.bottom : r.top - h.top
    if (gap >= 0 && gap < 7.5) barCrowding.push({ label: label(el), gapPx: round(gap) })
  }
  const small = interactive.filter((t) => !t.inSentence && (t.w < 43.5 || t.h < 43.5))

  // chrome in the first viewport: full-width fixed/sticky bars on the page, or the non-scrolling parts around an open sheet
  const bars: Array<{ top: number; bottom: number; what: string }> = []
  let chromeNote = 'fixed and sticky bars at least 60% of the width'
  let chromePx = 0
  if (dialog) {
    chromeNote = 'viewport height minus the visible height of the sheet\'s scrolling body (backdrop, sheet header and footer)'
    const scroller = [dialog, ...dialog.querySelectorAll<HTMLElement>('*')].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY)).sort((a, b) => b.clientHeight - a.clientHeight)[0]
    const r = (scroller ?? dialog).getBoundingClientRect()
    chromePx = vh - Math.max(0, Math.min(vh, r.bottom) - Math.max(0, r.top))
  } else {
    for (const el of all) {
      const s = getComputedStyle(el)
      if (s.position !== 'fixed' && s.position !== 'sticky') continue
      const r = el.getBoundingClientRect()
      if (r.width < vw * 0.6 || r.height > vh * 0.6 || r.bottom <= 0 || r.top >= vh) continue
      // a sticky element only counts as a bar while it is stuck to an edge or sits at the very top
      if (s.position === 'sticky' && r.top > 160) continue
      bars.push({ top: Math.max(0, r.top), bottom: Math.min(vh, r.bottom), what: `${el.tagName.toLowerCase()} "${label(el).slice(0, 40)}"` })
    }
    let covered = 0
    for (const b of [...bars].sort((a, b) => a.top - b.top)) {
      if (b.bottom <= covered) continue
      chromePx += b.bottom - Math.max(b.top, covered)
      covered = b.bottom
    }
  }

  // cards and sections above the fold
  const cards: Element[] = []
  for (const el of all) {
    if (el === root || cards.some((c) => c.contains(el))) continue
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (r.width < Math.min(vw, 672) * 0.55 || r.height < 48 || parseFloat(s.borderTopLeftRadius) <= 0) continue
    const framed = parseFloat(s.borderTopWidth) > 0 || s.boxShadow !== 'none' || !!hex(s.backgroundColor)
    if (framed) cards.push(el)
  }
  const cardsAboveFold = cards.filter((c) => c.getBoundingClientRect().top < vh && c.getBoundingClientRect().bottom > 0)

  // clipped or truncated text, and sideways scrolling
  const truncated: any[] = []
  const sideScroll: any[] = []
  for (const el of all) {
    const s = getComputedStyle(el)
    const overX = el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0
    const clamp = s.getPropertyValue('-webkit-line-clamp')
    const overY = !!clamp && clamp !== 'none' && el.scrollHeight > el.clientHeight + 1
    if (!overX && !overY) continue
    if (overX && /(auto|scroll)/.test(s.overflowX)) sideScroll.push({ label: label(el).slice(0, 60), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth })
    else if ((overX && (s.overflowX !== 'visible' || s.textOverflow === 'ellipsis')) || overY) {
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) truncated.push({ tag: el.tagName.toLowerCase(), text, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, ellipsis: s.textOverflow === 'ellipsis', lineClamp: overY || undefined })
    }
  }

  const buttonVariants: Record<string, { count: number; examples: string[] }> = {}
  // Role and state of each button, from what the element is (never from a list of colours per screen), and the looks it was drawn in.
  const buttonRoles: Record<string, string[]> = {}
  const roleOf = (el: HTMLElement, s: CSSStyleDeclaration) => {
    const role = el.getAttribute('role')
    const on = ['aria-selected', 'aria-pressed', 'aria-checked'].some((a) => el.getAttribute(a) === 'true')
    const words = (el.innerText ?? '').replace(/\s+/g, ' ').trim()
    if (el.hasAttribute('data-tonal')) return 'filled: tonal'
    if (el.getAttribute('aria-current') && el.getAttribute('aria-current') !== 'false') return 'current page'
    // Admin's tabs are chips below 768px and an underlined strip from there; every other tab list is a segmented control.
    if (role === 'tab' && el.closest('[data-wrap]')) return on ? 'chip: on' : 'chip'
    if (role === 'tab') return on ? 'segment: on' : 'icon'
    if (el.closest('.leaflet-container') || el.closest('nav, [data-bottom-nav]') || role === 'checkbox' || role === 'switch') return 'icon'
    if (!/[\p{L}\p{N}]/u.test(words)) return 'icon'
    if (el.hasAttribute('aria-pressed') || role === 'radio') return on ? 'chip: on' : 'chip'
    const box = el.getBoundingClientRect()
    const opens = el.closest('[data-row]') ? s.textAlign === 'left' || s.textAlign === 'start' : (s.textAlign === 'left' || s.textAlign === 'start') && box.height >= 56 && box.width >= vw * 0.4
    if (opens) return 'row'
    const paints = [hex(s.backgroundColor), hex(s.color), parseFloat(s.borderTopWidth) ? hex(s.borderTopColor) : null]
    const reds = ['--danger', '--text-danger'].map((t) => hex(getComputedStyle(document.documentElement).getPropertyValue(t).trim() || 'transparent')).filter(Boolean)
    if (paints.some((p) => p && reds.includes(p))) return paints[0] && reds.includes(paints[0]) ? 'red: filled' : parseFloat(s.borderTopWidth) ? 'red: outlined' : 'red: quiet'
    const action = ['--action', '--action-pressed'].map((t) => hex(getComputedStyle(document.documentElement).getPropertyValue(t).trim() || 'transparent'))
    if (paints[0] && action.includes(paints[0])) return 'filled'
    return parseFloat(s.borderTopWidth) && paints[2] ? 'outlined' : 'quiet'
  }
  for (const el of all.filter((e) => e.matches('button, [role="button"], a[class*="rounded"]'))) {
    const s = getComputedStyle(el)
    const key = `bg ${hex(s.backgroundColor)} | text ${hex(s.color)} | border ${parseFloat(s.borderTopWidth) ? `${s.borderTopWidth} ${hex(s.borderTopColor)}` : 'none'} | radius ${s.borderTopLeftRadius} | ${s.fontSize}/${s.fontWeight} | h ${Math.round(el.getBoundingClientRect().height)} | pad ${s.paddingTop} ${s.paddingLeft}`
    const v = (buttonVariants[key] ??= { count: 0, examples: [] })
    v.count++
    if (v.examples.length < 3) v.examples.push(label(el).slice(0, 40))
    const look = key.split(' | ').slice(0, 4).join(' | ')
    const looks = (buttonRoles[roleOf(el, s)] ??= [])
    if (!looks.includes(look)) looks.push(look)
  }

  // Filled buttons as round one counted them, kept for --original only. What is judged now is filledSweep, below.
  const rootStyle = getComputedStyle(document.documentElement)
  const token = (name: string) => {
    const v = rootStyle.getPropertyValue(name).trim()
    return v ? hex(v) : null
  }
  const action = token('--action')
  const chosen = '[role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="option"], [aria-pressed="true"], [aria-current]'
  const filledButtons = all
    .filter((el) => el.matches('button, a, [role="button"], input[type="submit"]') && !el.matches(chosen))
    .filter((el) => !!action && hex(getComputedStyle(el).backgroundColor) === action)
    .map((el) => label(el).slice(0, 40))

  // 12px (or smaller) text outside its four places: tab names, badges, counts, the month on a date tile
  const badge = (el: Element) => {
    for (let n: Element | null = el, i = 0; n && i < 2; n = n.parentElement, i++) {
      const s = getComputedStyle(n)
      if (hex(s.backgroundColor) && parseFloat(s.borderTopLeftRadius) > 0 && n.getBoundingClientRect().height <= 28 && (n.textContent ?? '').trim().length <= 30) return true
    }
    return false
  }
  const smallText: Array<{ text: string; px: string }> = []
  const longSmallText: Array<{ text: string; px: string }> = []
  for (const el of all) {
    if (el.closest('.leaflet-container') || el.tagName.toLowerCase() === 'svg') continue
    const own = ownText(el)
    if (!own || !/[\p{L}\p{N}]/u.test(own)) continue
    const s = getComputedStyle(el)
    const px = parseFloat(s.fontSize)
    if (px < 13 && !el.closest('nav, [data-bottom-nav], [data-trip-hue]') && !/^[\d\s.,+]+$/.test(own) && !badge(el)) smallText.push({ text: own.slice(0, 60), px: s.fontSize })
    if (px < 16 && s.display !== 'inline') {
      // the paragraph as read: its own words and those of the inline elements in it
      const words = [...el.childNodes]
        .filter((n) => n.nodeType === 3 || (n.nodeType === 1 && getComputedStyle(n as Element).display === 'inline'))
        .map((n) => n.textContent ?? '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
      if (words.length >= 120) longSmallText.push({ text: words.slice(0, 60), px: s.fontSize })
    }
  }

  // colours of the app itself: not avatars or chart marks (they carry an inline background) and not the map
  const TOKENS = [
    'surface-page', 'surface-raised', 'surface-sunken', 'surface-sheet', 'surface-bar', 'surface-overlay', 'text-primary', 'text-secondary', 'text-muted',
    'border-subtle', 'border-default', 'border-control', 'action', 'action-pressed', 'on-action', 'action-soft', 'text-action', 'danger', 'on-danger',
    'text-danger', 'surface-danger-soft', 'text-success', 'surface-success-soft', 'text-warn', 'surface-warn-soft',
  ]
  const tokenValues = new Set(TOKENS.map((t) => token(`--${t}`)).filter(Boolean) as string[])
  for (const tile of document.querySelectorAll('[data-trip-hue]')) {
    const s = getComputedStyle(tile)
    for (const v of [s.backgroundColor, s.color]) {
      const c = hex(v)
      if (c) tokenValues.add(c)
    }
  }
  const appColours = new Set<string>()
  const appColoursOriginal = new Set<string>()
  for (const el of all) {
    if (el.closest('.leaflet-container, [data-avatar], [style*="background"]') || el.tagName.toLowerCase() === 'svg') continue
    const s = getComputedStyle(el)
    const found = [ownText(el) ? hex(s.color) : null, hex(s.backgroundColor)]
    for (const k of ['Top', 'Right', 'Bottom', 'Left'] as const) if (parseFloat((s as any)[`border${k}Width`]) > 0 && (s as any)[`border${k}Style`] !== 'none') found.push(hex((s as any)[`border${k}Color`]))
    const disc = !!el.closest('[style*="--disc"]')
    if (disc) excluded.discColourElements++
    for (const c of found) {
      if (!c) continue
      appColoursOriginal.add(c)
      if (!disc) appColours.add(c)
    }
  }
  const offTokens = (from: Set<string>) => [...from].filter((c) => !tokenValues.has(c)).sort()

  // Loading rows and blocks still on the page: there should be none unless the screen is about loading.
  const loadingRows =
    document.querySelectorAll('[role="status"][aria-label="Loading"]').length + all.filter((el) => /^Loading(…|\.\.\.)$/.test(ownText(el))).length

  // Words broken over two lines. A web address may break anywhere, any word may break at a hyphen, and at 320 a word of more than 16 letters may
  // break. Chinese and Japanese break between any two characters, so they are not words here.
  const address = /:\/\/|^www\.|^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/|$)/i
  const brokenWords: Array<{ word: string; text: string }> = []
  const range = document.createRange()
  for (const el of all) {
    if (el.closest('.leaflet-container') || el.tagName.toLowerCase() === 'svg') continue
    for (const node of el.childNodes) {
      if (node.nodeType !== 3) continue
      const text = node.textContent ?? ''
      for (const token of text.matchAll(/\S+/g)) {
        if (address.test(token[0])) continue
        for (const part of token[0].matchAll(/[^\-\u2010\u2012-\u2014]+/g)) {
          const word = part[0]
          if (!/[\p{L}\p{N}]/u.test(word) || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) continue
          if (vw <= 320 && (word.match(/\p{L}/gu)?.length ?? 0) > 16) continue
          const start = token.index! + part.index!
          range.setStart(node, start)
          range.setEnd(node, start + word.length)
          const lines = [...range.getClientRects()].filter((r) => r.width > 0.5)
          if (lines.some((r) => r.top >= Math.min(...lines.map((l) => l.bottom)) - 1)) brokenWords.push({ word: word.slice(0, 40), text: text.replace(/\s+/g, ' ').trim().slice(0, 80) })
        }
      }
    }
  }

  // Where the content starts and ends: the outer edges of the cards, notices and wide buttons in <main>. Words alone say nothing about the right edge,
  // and a wrapper with no paint of its own says nothing about either.
  let edges = null as { left: number; right: number } | null
  const main = dialog ? null : document.querySelector('main')
  if (main) {
    const pageColour = hex(getComputedStyle(document.body).backgroundColor)
    const movesSideways = (el: Element) => {
      for (let n: Element | null = el.parentElement; n && n !== main; n = n.parentElement) if (/(auto|scroll)/.test(getComputedStyle(n).overflowX) && n.scrollWidth > n.clientWidth + 1) return true
      return false
    }
    for (const el of all) {
      if (el === main || !main.contains(el) || el.closest('.leaflet-container') || pinned(el) || movesSideways(el)) continue
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      if (r.width < Math.min(vw, 672) * 0.5 || r.height < 24) continue
      const background = hex(s.backgroundColor)
      const boxed = (['Top', 'Right', 'Bottom', 'Left'] as const).every((k) => parseFloat((s as any)[`border${k}Width`]) > 0 && hex((s as any)[`border${k}Color`]))
      if (!boxed && (!background || background === pageColour)) continue
      edges = { left: Math.min(edges?.left ?? r.left, round(r.left)), right: Math.max(edges?.right ?? r.right, round(r.right)) }
    }
  }

  // A " · " that starts or ends a line: it separates nothing. The line is the block the dot's words are laid out in (the parts of a meta line are
  // one line, however they are boxed); a dot cut off outside an overflow box is not drawn and does not count.
  const strandedSeparators: string[] = []
  for (const el of all) {
    for (const node of el.childNodes) {
      const text = node.nodeType === 3 ? (node.textContent ?? '') : ''
      for (let at = text.indexOf('·'); at >= 0; at = text.indexOf('·', at + 1)) {
        range.setStart(node, at)
        range.setEnd(node, at + 1)
        const dot = range.getBoundingClientRect()
        if (dot.width < 0.5) continue
        let cut = false
        for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
          const box = n.getBoundingClientRect()
          if (getComputedStyle(n).overflowX === 'hidden' && (dot.left + dot.width / 2 < box.left || dot.left + dot.width / 2 > box.right)) cut = true
        }
        if (cut) continue
        let line: Element = el.closest('[data-meta-parts]') ?? el
        while (!line.matches('[data-meta-parts]') && line.parentElement && (/^(inline|contents)/.test(getComputedStyle(line).display) || /flex|grid/.test(getComputedStyle(line.parentElement).display))) line = line.parentElement
        let before = false
        let after = false
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
        for (let other = walker.nextNode(); other && !(before && after); other = walker.nextNode()) {
          for (const word of (other.textContent ?? '').matchAll(/[^\s·]+/g)) {
            range.setStart(other, word.index!)
            range.setEnd(other, word.index! + word[0].length)
            for (const r of range.getClientRects()) {
              const middle = dot.top + dot.height / 2
              if (r.width < 0.5 || middle < r.top || middle > r.bottom) continue
              if (r.left < dot.left) before = true
              if (r.right > dot.right) after = true
            }
          }
        }
        if (!before || !after) strandedSeparators.push((line.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80))
      }
    }
  }

  // The bar of a trip's sections: exactly one of them is the place you are, and "Add" never looks like it.
  const bar = [...document.querySelectorAll<HTMLElement>('nav[aria-label="Trip sections"]')].find((n) => n.getBoundingClientRect().height > 0 && n.querySelector('[data-add]'))
  const paintedIcon = (b: Element) => {
    const icon = b.querySelector('[data-nav-icon]')
    return !!icon && !!hex(getComputedStyle(icon).backgroundColor)
  }
  const navFaults: string[] = []
  if (bar) {
    const buttons = [...bar.querySelectorAll('button')]
    const current = buttons.filter((b) => b.getAttribute('aria-current'))
    if (current.length !== 1) navFaults.push(`${current.length} sections marked current`)
    for (const b of buttons) {
      if (b.matches('[data-add]') ? b.hasAttribute('aria-current') || paintedIcon(b) : paintedIcon(b) !== b.hasAttribute('aria-current')) navFaults.push(`"${label(b)}" is drawn as the current section and is not, or the other way about`)
    }
  }

  // With no connection, nothing that saves looks usable.
  const offlineFaults = navigator.onLine
    ? []
    : [...root.querySelectorAll('[data-write]'), ...(bar ? bar.querySelectorAll('[data-write]') : [])].filter((el) => visible(el) && el.getAttribute('aria-disabled') !== 'true').map((el) => label(el))

  return {
    strandedSeparators,
    navFaults,
    offlineFaults,
    smallText,
    longSmallText,
    appColours: [...appColours].sort(),
    offTokenColours: offTokens(appColours),
    loadingRows,
    brokenWords,
    edges,
    excluded,
    original: { filledButtons, appColours: [...appColoursOriginal].sort(), offTokenColours: offTokens(appColoursOriginal), shadows: shadowsOriginal, radii: radiiOriginal, crowdedPairs: crowdedOriginal, crowdedTappable },
    viewport: { width: vw, height: vh },
    pageHeight: document.documentElement.scrollHeight,
    horizontalPageOverflow: document.documentElement.scrollWidth > vw,
    scope: dialog ? `top sheet: ${dialog.getAttribute('aria-label') ?? dialog.querySelector('h1,h2,h3')?.textContent ?? ''}` : 'page',
    outline,
    textStyles,
    sizeWeight,
    fontFamilies: [...families],
    distinctFontSizes: fontSizes.size,
    distinctColours: Object.keys(colours).length,
    colours,
    spacing,
    radii,
    borders,
    shadows,
    interactive,
    crowdedPairs: crowded,
    barCrowding,
    under44px: small.length,
    chrome: { px: Math.round(chromePx), percent: Math.round((chromePx / vh) * 100), note: chromeNote, bars },
    cardsAboveFold: cardsAboveFold.length,
    sectionsAboveFold: all.filter((e) => e.matches('section, [role="region"]') && e.getBoundingClientRect().top < vh && e.getBoundingClientRect().bottom > 0).length,
    truncated,
    sideScroll,
    buttonVariants,
    buttonRoles,
  }
}

/**
 * Runs inside the page: what the pinned bars still hide when the page cannot scroll any further. At the top nothing may sit under the header, and at
 * the bottom nothing may sit under the bottom bar. Sheets are left alone (their header and footer are outside the scrolling part). Leaves the page
 * scrolled where it found it. Must be self-contained.
 */
export async function measureEnds() {
  if ([...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some((d) => d.getBoundingClientRect().height > 0)) return []
  const vw = window.innerWidth
  const vh = window.innerHeight
  const was = window.scrollY
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const out: Array<{ bar: 'header' | 'bottom'; text: string; byPx: number }> = []
  const check = (which: 'header' | 'bottom') => {
    const bars = [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => {
      const s = getComputedStyle(el)
      if (s.position !== 'fixed' && s.position !== 'sticky') return false
      const r = el.getBoundingClientRect()
      if (r.width < vw * 0.6 || r.height < 2 || r.height > vh * 0.6) return false
      return which === 'header' ? r.top <= 1 && r.bottom > 0 : r.bottom >= vh - 1 && r.top > vh / 2
    })
    for (const el of document.querySelectorAll<HTMLElement>('main *')) {
      const words = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(' ').trim()
      if (!words && !el.matches('button, a[href], input, select, textarea')) continue
      if (bars.some((b) => b.contains(el)) || el.closest('.sr-only, .leaflet-container') || getComputedStyle(el).visibility !== 'visible') continue
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      for (const bar of bars) {
        const b = bar.getBoundingClientRect()
        const by = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)
        if (by > 1) {
          out.push({ bar: which, text: (words || el.getAttribute('aria-label') || el.tagName.toLowerCase()).slice(0, 60), byPx: Math.round(by) })
          break
        }
      }
    }
  }
  window.scrollTo(0, 0)
  await frame()
  check('header')
  window.scrollTo(0, document.documentElement.scrollHeight)
  await frame()
  check('bottom')
  window.scrollTo(0, was)
  await frame()
  return out
}

export interface PaintedButton {
  label: string
  /** 'filled': painted with --action, --action-pressed or --danger. 'tonal': a main button while something is missing, which is not filled. */
  kind: 'filled' | 'tonal'
  /** 'page', or the name of the sheet it is in. */
  layer: string
  /** It can be tapped without closing anything: it is in the top sheet, or drawn over it. */
  top: boolean
  inView: boolean
}

/**
 * Runs inside the page: every filled and every tonal button in the whole document (sheets, portals, pinned bars, scrolled-away parts), judged by what is
 * painted. Class names are not read. Chosen things (tabs, chips, segments, tick boxes) are not buttons of this kind. Must be self-contained.
 */
export function filledSweep(): PaintedButton[] {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const rgba = (colour: string) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = colour
    ctx.fillRect(0, 0, 1, 1)
    return ctx.getImageData(0, 0, 1, 1).data.join(',')
  }
  const root = getComputedStyle(document.documentElement)
  const paints = new Set(['--action', '--action-pressed', '--danger'].map((t) => root.getPropertyValue(t).trim()).filter(Boolean).map(rgba))
  const painted = (el: Element) => {
    const bg = getComputedStyle(el).backgroundColor
    return bg !== 'rgba(0, 0, 0, 0)' && paints.has(rgba(bg))
  }
  const visible = (el: Element) => {
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (s.visibility !== 'visible' || s.display === 'none' || r.width < 2 || r.height < 2) return false
    for (let n: Element | null = el; n; n = n.parentElement) if (Number(getComputedStyle(n).opacity) === 0 || n.classList.contains('sr-only')) return false
    return true
  }
  const DIALOG = '[role="dialog"], [role="alertdialog"]'
  // The outermost only: a question asked inside a sheet is part of that sheet.
  const sheets = [...document.querySelectorAll<HTMLElement>(DIALOG)].filter((d) => !d.parentElement?.closest(DIALOG) && d.getBoundingClientRect().height > 0)
  const topSheet = sheets[sheets.length - 1]
  const name = (d: Element) =>
    d.getAttribute('aria-label') ?? document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent ?? d.querySelector('h1, h2, h3')?.textContent ?? '(unnamed sheet)'
  const hit = (el: Element) => {
    const r = el.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!at && el.contains(at)
  }
  const chosen = '[role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="option"], [aria-pressed="true"], [aria-selected="true"], [aria-current]:not([aria-current="false"])'
  const found: PaintedButton[] = []
  for (const el of document.querySelectorAll<HTMLElement>('button, a, [role="button"], input[type="submit"], input[type="button"]')) {
    if (el.matches(chosen) || !visible(el)) continue
    const box = el.getBoundingClientRect()
    // Painted itself, or by a child that covers most of it.
    const filled =
      painted(el) ||
      [...el.querySelectorAll('*')].some((child) => {
        if (!painted(child) || !visible(child)) return false
        const r = child.getBoundingClientRect()
        const covered = Math.max(0, Math.min(r.right, box.right) - Math.max(r.left, box.left)) * Math.max(0, Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top))
        return covered >= 0.8 * box.width * box.height
      })
    if (!filled && !el.hasAttribute('data-tonal')) continue
    const sheet = sheets.find((d) => d.contains(el))
    const inView = hit(el)
    found.push({
      label: (el.getAttribute('aria-label') || el.innerText || (el as HTMLInputElement).value || el.tagName.toLowerCase()).replace(/\s+/g, ' ').trim().slice(0, 40),
      kind: filled ? 'filled' : 'tonal',
      layer: sheet ? name(sheet).trim() : 'page',
      // Under a sheet the page is inert and covered. What is in no sheet and can still be hit (a toast, a bar) is on top with it.
      top: !topSheet || sheet === topSheet || (!sheet && !el.closest('[inert]') && inView),
      inView,
    })
  }
  return found
}

/** The main actions of the top layer, filled and tonal together: a screen may have one. */
export const judged = (found: PaintedButton[]) => found.filter((b) => b.top).map((b) => (b.kind === 'tonal' ? `${b.label} (tonal)` : b.label))
