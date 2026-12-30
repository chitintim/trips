// @vitest-environment happy-dom
/** Asking for lasting storage when something is kept, who is told Safari may clear it, and the words the app no longer uses. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { ExpenseWizardDraft } from '../../features/expenses/editor/wizardState'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
const AGENTS = {
  iphone: IPHONE,
  ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
  chromeOnIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/130.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
}

const set = (name: string, value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true })
const as = (agent: string, touches = 0) => {
  set('userAgent', agent)
  set('maxTouchPoints', touches)
}
const draft = { clientId: 'c1', amount: '12' } as ExpenseWizardDraft
/** Each test is a new page load: what has been asked already is forgotten. */
const load = async () => ({ ...(await import('./phone')), ...(await import('../../features/expenses/lib/keptExpenses')) })

beforeEach(() => {
  vi.resetModules()
  // Node's own localStorage global stands in front of happy-dom's: a plain one of the test's own.
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size
    },
  })
  as(IPHONE, 5)
  set('standalone', undefined)
})
afterEach(() => {
  cleanup()
  set('storage', undefined)
  vi.unstubAllGlobals()
})

describe('asking the browser to keep what is waiting', () => {
  it('asks once, when an expense is kept and not before', async () => {
    const persist = vi.fn(async () => true)
    set('storage', { persist })
    const { keepExpense } = await load()
    expect(persist).not.toHaveBeenCalled()
    expect(keepExpense('u', 't', draft)).toBe(true)
    expect(keepExpense('u', 't', { ...draft, clientId: 'c2' })).toBe(true)
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['there is no storage manager', undefined],
    ['there is no persist', {}],
    ['it says no', { persist: async () => false }],
    ['it rejects', { persist: () => Promise.reject(new Error('no')) }],
    ['it throws', { persist: () => { throw new Error('no') } }],
    ['it answers nothing', { persist: () => undefined }],
  ])('still keeps the expense when %s', async (_name, storage) => {
    set('storage', storage)
    const { keepExpense, listKept } = await load()
    expect(keepExpense('u', 't', draft)).toBe(true)
    expect(listKept('u', 't')).toHaveLength(1)
  })

  it('a saved copy asks only where the browser puts no question on the screen; a kept expense asks everywhere', async () => {
    const persist = vi.fn(async () => true)
    set('storage', { persist })
    as(AGENTS.firefox)
    const { askToPersist } = await load()
    askToPersist('copy')
    expect(persist).not.toHaveBeenCalled()
    askToPersist('unsent')
    expect(persist).toHaveBeenCalledTimes(1)
    as(AGENTS.android)
    askToPersist('copy')
    expect(persist).toHaveBeenCalledTimes(2)
  })
})

describe('who is told that Safari may clear it', () => {
  it.each([
    ['Safari on an iPhone', AGENTS.iphone, 5, undefined, true],
    ['an iPad that calls itself a Mac', AGENTS.ipadAsMac, 5, undefined, true],
    ['Safari on a Mac', AGENTS.ipadAsMac, 0, undefined, true],
    ['a Mac site added to the Dock', AGENTS.ipadAsMac, 0, true, false],
    ['Chrome on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 0, undefined, false],
    ['the Home Screen app', AGENTS.iphone, 5, true, false],
    ['Chrome on an iPhone', AGENTS.chromeOnIphone, 5, undefined, false],
    ['an Android phone', AGENTS.android, 5, undefined, false],
  ])('%s', async (_name, agent, touches, standalone, told) => {
    as(agent, touches)
    set('standalone', standalone)
    const { isSafariTab } = await load()
    expect(isSafariTab()).toBe(told)
  })

  it.each([
    ['an iPhone', AGENTS.iphone, 5, true],
    ['an Android phone', AGENTS.android, 5, false],
    ['a Mac', AGENTS.ipadAsMac, 0, false],
  ])('the Home Screen help says what does not move across, and names what is waiting only where that is so: %s', async (_name, agent, touches, said) => {
    as(agent, touches)
    set('standalone', undefined)
    const { authStore } = await import('../auth/authStore')
    vi.spyOn(authStore, 'start').mockImplementation(() => {})
    const state = { ...authStore.getSnapshot(), user: { id: 'u' } } as ReturnType<typeof authStore.getSnapshot>
    vi.spyOn(authStore, 'getSnapshot').mockReturnValue(state)
    const { keepExpense } = await load()
    keepExpense('u', 't', draft)
    const { HomeScreenHelp } = await import('../../components/HomeScreenHelp')
    render(<HomeScreenHelp />)
    screen.getByRole('button', { name: 'Add Trips to your Home Screen' }).click()
    expect(await screen.findByText(/Trips saved in Safari don.t move across/)).toBeTruthy()
    expect(screen.queryByText("Add the expense on this phone first. It doesn't move across either.") !== null).toBe(said)
  })
})

/** A promise about keeping that the phone cannot keep (the storage can be cleared, and nothing is sent by itself). */
const BANNED = /be here next time|kept on this phone until|stays on this phone until|sent when (there is|you have) signal|safe on this phone/i
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []))

it('the app makes none of the old promises', () => {
  const src = join(__dirname, '../..')
  expect(files(src).filter((f) => BANNED.test(readFileSync(f, 'utf8')))).toEqual([])
})
