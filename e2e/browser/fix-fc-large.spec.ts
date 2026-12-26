/* eslint-disable */
/** Nothing clipped and nothing sideways on the people, organiser, trips-list, account and sign-in screens at twice the text size (review 128). */
import { test, expect } from '../support/test'
import { SCREENS } from '../design/screens'
import { openScreen } from '../design/prepare'

const MINE = new Set(['sign-in', 'sign-up', 'join', 'forgot-password', 'dashboard', 'people', 'travel', 'profile', 'account', 'organise', 'admin'])

function cut() {
  const vw = document.documentElement.clientWidth
  const dialogs = [...document.querySelectorAll('[role="dialog"]')] as HTMLElement[]
  const root: HTMLElement = dialogs.filter((d) => !d.closest('[inert]')).pop() ?? document.body
  const vis = (e: Element) => !e.closest('[inert],[hidden],.sr-only,.leaflet-container') && getComputedStyle(e).visibility !== 'hidden'
  const clip = (e: Element, r: DOMRect) => {
    let L = r.left, R = r.right, T = r.top, B = r.bottom, lost: string | null = null
    // Not the body: its overflow is the screen's (a sheet locks the scroll there), so its box clips nothing, and it can end above the bottom of the
    // screen while a sheet, fixed to the screen, is drawn below it. Sideways overflow of the page is read below, in `side`.
    for (let p: Element | null = e; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p), q = p.getBoundingClientRect()
      const hx = /(hidden|clip)/.test(s.overflowX), sx = /(auto|scroll)/.test(s.overflowX), hy = /(hidden|clip)/.test(s.overflowY), sy = /(auto|scroll)/.test(s.overflowY)
      if (hx && (L < q.left - 2 || R > q.right + 2) && s.textOverflow !== 'ellipsis') lost = `x by ${Math.round(Math.max(q.left - L, R - q.right))} in ${p.tagName}.${String(p.className).slice(0, 50)}`
      if (hy && !sy && (T < q.top - 4 || B > q.bottom + 4) && s.webkitLineClamp === 'none') lost = `y by ${Math.round(Math.max(q.top - T, B - q.bottom))} in ${p.tagName}.${String(p.className).slice(0, 50)}`
      if (hx || sx) { L = Math.max(L, q.left); R = Math.min(R, q.right) }
      if (hy || sy) { T = Math.max(T, q.top); B = Math.min(B, q.bottom) }
    }
    return { L, R, T, B, lost }
  }
  const out: { cut: string[]; overlap: string[]; side: string[] } = { cut: [], overlap: [], side: [] }
  const rects: Array<{ e: Element; t: string; L: number; R: number; T: number; B: number }> = []
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) {
    const e = w.currentNode.parentElement!
    const t = (w.currentNode.textContent ?? '').trim()
    // MetaText's leading dot is hung outside its box on purpose, so that no line starts with one
    if (!t || t === '·' || !vis(e)) continue
    const range = document.createRange(); range.selectNodeContents(w.currentNode)
    for (const r of range.getClientRects()) if (r.width > 1) {
      const c = clip(e, r)
      if (c.lost) out.cut.push(`"${t.slice(0, 40)}" ${c.lost}`)
      if (c.R - c.L > 2 && c.B - c.T > 2) rects.push({ e, t, ...c })
    }
  }
  // fields whose value or placeholder does not fit
  for (const i of root.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file])')) if (vis(i) && i.value && i.value.length <= 12 && i.scrollWidth > i.clientWidth + 2) out.cut.push(`field value "${i.value}" ${i.scrollWidth}>${i.clientWidth}`)
  // A closed native select shows what fits of the choice; the whole list opens full size. One squeezed to nothing is a fault.
  for (const s of root.querySelectorAll('select')) if (vis(s) && s.getClientRects().length && s.clientWidth - parseFloat(getComputedStyle(s).paddingLeft) - parseFloat(getComputedStyle(s).paddingRight) < 40) out.cut.push(`select squeezed to ${s.clientWidth}`)
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j]
    if (a.e === b.e) continue
    const x = Math.min(a.R, b.R) - Math.max(a.L, b.L), y = Math.min(a.B, b.B) - Math.max(a.T, b.T)
    if (x > 3 && y > 6) out.overlap.push(`"${a.t.slice(0, 25)}" x "${b.t.slice(0, 25)}" ${Math.round(x)}x${Math.round(y)}`)
  }
  for (const sc of [root, ...root.querySelectorAll('*')] as HTMLElement[]) {
    const s = getComputedStyle(sc)
    if (!/(auto|scroll)/.test(s.overflowX) && sc !== document.body) continue
    if (!vis(sc) || sc.scrollWidth <= sc.clientWidth + 1) continue
    const q = sc.getBoundingClientRect(), edge = q.left + sc.clientWidth
    const bad = ([...sc.querySelectorAll('*')] as HTMLElement[]).filter((e) => vis(e) && e.getBoundingClientRect().right > edge + 1)
    const deepest = bad.filter((e) => !bad.some((o) => o !== e && e.contains(o))).slice(0, 3)
    const tops = bad.filter((e) => !bad.includes(e.parentElement!)).slice(0, 3)
    out.side.push(`${sc.tagName}.${String(sc.className).slice(0, 90)} ${sc.scrollWidth}>${sc.clientWidth} :: top ${tops.map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`).join(' ; ')} :: deep ${deepest.map((e) => `${e.tagName}"${(e.textContent || e.getAttribute('aria-label') || '').slice(0, 30)}"@${Math.round(e.getBoundingClientRect().right)}`).join(' ; ')}`)
  }
  return out
}

for (const screen of SCREENS.filter((s) => MINE.has(s.screen) || [88, 108].includes(s.nn))) {
  test(`${screen.nn} ${screen.screen} ${screen.state} ${screen.viewer}: twice the text size`, async ({ page, mock, isMobile }) => {
    test.skip(!isMobile, 'phone widths')
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 320, height: 568 })
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = 'html{font-size:200% !important}'; document.head.appendChild(st) }))
    await openScreen(page, mock, screen)
    const found: string[] = []
    for (const [width, height] of [[320, 568], [390, 844]]) {
      await page.setViewportSize({ width, height })
      // Two frames: the page is laid out again for the new size before it is read.
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
      const r = await page.evaluate(cut)
      found.push(...[...r.cut, ...r.side].map((line) => `${width}: ${line}`))
    }
    expect(found).toEqual([])
  })
}
