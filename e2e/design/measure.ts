/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed page data */
/** Runs inside the page: describes a screen in numbers for reviewers who cannot see it. Must be self-contained. */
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
  const borders: Record<string, number> = {}
  const shadows: Record<string, number> = {}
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
    if (s.borderTopLeftRadius !== '0px') bump(radii, s.borderTopLeftRadius)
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
      if (real.length) bump(shadows, real.join(', '))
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
  const interactive = targets.map((el) => {
    const r = el.getBoundingClientRect()
    return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), label: label(el), x: round(r.left), y: round(r.top + scrollY), w: round(r.width), h: round(r.height), disabled: (el as HTMLButtonElement).disabled || undefined }
  })
  const crowded: any[] = []
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      if (targets[i].contains(targets[j]) || targets[j].contains(targets[i])) continue
      const a = interactive[i]
      const b = interactive[j]
      const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w))
      const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h))
      const gap = Math.hypot(dx, dy)
      if (gap < 8) crowded.push({ a: a.label, b: b.label, gapPx: round(gap), overlapping: dx === 0 && dy === 0 })
    }
  }
  const small = interactive.filter((t) => t.w < 44 || t.h < 44)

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
  for (const el of all.filter((e) => e.matches('button, [role="button"], a[class*="rounded"]'))) {
    const s = getComputedStyle(el)
    const key = `bg ${hex(s.backgroundColor)} | text ${hex(s.color)} | border ${parseFloat(s.borderTopWidth) ? `${s.borderTopWidth} ${hex(s.borderTopColor)}` : 'none'} | radius ${s.borderTopLeftRadius} | ${s.fontSize}/${s.fontWeight} | h ${Math.round(el.getBoundingClientRect().height)} | pad ${s.paddingTop} ${s.paddingLeft}`
    const v = (buttonVariants[key] ??= { count: 0, examples: [] })
    v.count++
    if (v.examples.length < 3) v.examples.push(label(el).slice(0, 40))
  }

  return {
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
    under44px: small.length,
    chrome: { px: Math.round(chromePx), percent: Math.round((chromePx / vh) * 100), note: chromeNote, bars },
    cardsAboveFold: cardsAboveFold.length,
    sectionsAboveFold: all.filter((e) => e.matches('section, [role="region"]') && e.getBoundingClientRect().top < vh && e.getBoundingClientRect().bottom > 0).length,
    truncated,
    sideScroll,
    buttonVariants,
  }
}
