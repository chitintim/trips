// @vitest-environment happy-dom
// The two inline scripts in index.html (the deep-link decoder and the bundle self-heal) run before any app code, so they are tested as
// they are written there: extracted from the file and run against a stand-in `window`.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inlineScriptBodies } from './csp'

const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
function scriptById(id: string): string {
  const m = new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html)
  if (!m) throw new Error(`no script ${id}`)
  return m[1]
}

describe('spa-redirect-decoder (index.html) with public/404.html', () => {
  const decoder = scriptById('spa-redirect-decoder')
  function run(search: string, pathname = '/', hash = ''): string | null {
    const replaceState = vi.fn()
    new Function('window', decoder)({ location: { search, pathname, hash }, history: { replaceState } })
    return replaceState.mock.calls[0] ? (replaceState.mock.calls[0][2] as string) : null
  }
  it('restores a deep link and drops the cache-busting _v part', () => {
    expect(run('?/ab12/expenses&_v=1767225600000')).toBe('/ab12/expenses')
  })
  it('keeps the original query string, in order, with & between its parts', () => {
    expect(run('?/ab12&_v=17&t=1~and~x=2')).toBe('/ab12?t=1&x=2')
  })
  it('keeps the hash, and leaves a normal address alone', () => {
    expect(run('?/ab12&_v=17', '/', '#frag')).toBe('/ab12#frag')
    expect(run('?a=1')).toBeNull()
    expect(run('')).toBeNull()
  })
  it('still understands an address from the old 404 page (no _v)', () => {
    expect(run('?/ab12&t=1')).toBe('/ab12?t=1')
  })
  it('404.html adds _v and encodes the rest the way the decoder expects', () => {
    const f404 = readFileSync(resolve(process.cwd(), 'public/404.html'), 'utf8')
    const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(f404)![1]
    const replace = vi.fn()
    new Function('window', script)({ location: { protocol: 'https:', hostname: 'trips.fontem.ai', port: '', pathname: '/ab12/x&y', search: '?t=1&u=2', hash: '#h', replace } })
    const target = new URL(replace.mock.calls[0][0] as string)
    expect(target.pathname).toBe('/')
    expect(target.search).toMatch(/^\?\/ab12\/x~and~y&_v=\d+&t=1~and~u=2$/)
    expect(target.hash).toBe('#h')
    // and the decoder turns it back
    expect(run(target.search)).toBe('/ab12/x&y?t=1&u=2')
  })
})

describe('bundle-heal (index.html)', () => {
  const shim = scriptById('bundle-heal')
  let store: Record<string, string>
  let reload: ReturnType<typeof vi.fn>
  let fetchMock: ReturnType<typeof vi.fn>
  let fakeWin: Record<string, unknown>
  let listeners: Array<(ev: unknown) => void>
  let timers: Array<{ fn: () => void; ms: number }>
  let clock: number

  function boot(doc: Document = document) {
    new Function('window', 'document', `(function(window, document){ var w = window, d = document; ${shim.replace(/^[\s\S]*?\(function\(w, d\) \{/, '').replace(/\}\)\(window, document\);\s*$/, '')} })(window, document)`)(fakeWin, doc)
  }
  function failing(tag: 'SCRIPT' | 'LINK', url: string) {
    return { target: { tagName: tag, src: tag === 'SCRIPT' ? url : '', href: tag === 'LINK' ? url : '' } }
  }
  const fire = (ev: unknown) => listeners.forEach((l) => l(ev))
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

  beforeEach(() => {
    store = {}
    clock = 1_000_000
    reload = vi.fn()
    fetchMock = vi.fn(() => Promise.resolve({}))
    listeners = []
    timers = []
    document.body.innerHTML = '<div id="root"></div>'
    vi.spyOn(Date.prototype, 'getTime').mockImplementation(() => clock)
    fakeWin = {
      location: { origin: 'https://trips.fontem.ai', href: 'https://trips.fontem.ai/ab12', reload },
      sessionStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v } },
      addEventListener: (_t: string, fn: (ev: unknown) => void) => { listeners.push(fn) },
      fetch: fetchMock,
      setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length },
    }
  })
  afterEach(() => vi.restoreAllMocks())

  it('refreshes once, past the cache, when one of our own scripts fails to load', async () => {
    boot()
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/index-OLD.js'))
    expect(fetchMock).toHaveBeenCalledWith('https://trips.fontem.ai/ab12', { cache: 'reload', credentials: 'same-origin' })
    // the broken file itself is fetched past the cache as well
    expect(fetchMock).toHaveBeenCalledWith('https://trips.fontem.ai/assets/index-OLD.js', { cache: 'reload', credentials: 'same-origin' })
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    // and the give-up timer cannot undo or repeat it
    timers.forEach((t) => t.ms === 8000 && t.fn())
    expect(reload).toHaveBeenCalledTimes(1)
    expect(store['bundle-heal-at']).toBe(String(clock))
  })

  it('also heals when a stylesheet of ours fails', async () => {
    boot()
    fire(failing('LINK', 'https://trips.fontem.ai/assets/index-OLD.css'))
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload when the server does not answer: it offers the Reload link', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error('network')))
    boot()
    fire(failing('LINK', 'https://trips.fontem.ai/assets/index-OLD.css'))
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(document.getElementById('bundle-heal-msg')).not.toBeNull()
  })

  it('leaves it alone when a refresh is already on its way', () => {
    boot()
    fakeWin.__tripsRefreshing = true
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/a.js'))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(document.getElementById('bundle-heal-msg')).toBeNull()
  })

  it('does not loop: a second failure within two minutes shows a Reload link instead', () => {
    boot()
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/a.js'))
    reload.mockClear()
    fakeWin.__tripsRefreshing = false // the refreshed page
    clock += 60_000
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/b.js'))
    expect(reload).not.toHaveBeenCalled()
    const msg = document.getElementById('bundle-heal-msg')
    expect(msg?.textContent).toMatch(/could not finish loading/i)
    expect(msg?.querySelector('a')?.textContent).toBe('Reload')
    // shown once only
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/c.js'))
    expect(document.querySelectorAll('#bundle-heal-msg')).toHaveLength(1)
  })

  it('heals again for a later, unrelated deploy (after two minutes)', () => {
    boot()
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/a.js'))
    fakeWin.__tripsRefreshing = false
    clock += 121_000
    fetchMock.mockClear()
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/b.js'))
    expect(fetchMock).toHaveBeenCalledTimes(2) // the page and the broken file
  })

  it('ignores other sites, other element types and plain window errors', () => {
    boot()
    fire(failing('SCRIPT', 'https://cdn.other.example/x.js'))
    fire({ target: { tagName: 'IMG', src: 'https://trips.fontem.ai/missing.png' } })
    fire({ target: fakeWin })
    fire({})
    expect(fetchMock).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('shows the Reload link when the page is still empty after 20 s, and stays quiet when the app drew something', () => {
    boot()
    const watchdog = timers.find((t) => t.ms === 20000)!
    document.getElementById('root')!.innerHTML = '<main>app</main>'
    watchdog.fn()
    expect(document.getElementById('bundle-heal-msg')).toBeNull()
    document.getElementById('root')!.innerHTML = ''
    watchdog.fn()
    expect(document.getElementById('bundle-heal-msg')).not.toBeNull()
  })

  it('never reloads while offline: a running app stays, an empty page gets the Reload link', () => {
    fakeWin.navigator = { onLine: false }
    boot()
    document.getElementById('root')!.innerHTML = '<main>app</main>'
    fire(failing('LINK', 'https://trips.fontem.ai/assets/ChatSheet-x.js'))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(document.getElementById('bundle-heal-msg')).toBeNull()
    document.getElementById('root')!.innerHTML = ''
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/index-x.js'))
    expect(document.getElementById('bundle-heal-msg')).not.toBeNull()
    expect(reload).not.toHaveBeenCalled()
  })

  it('never reloads by itself when storage is blocked, so it cannot loop', async () => {
    ;(fakeWin.sessionStorage as { getItem: () => never }).getItem = () => { throw new Error('blocked') }
    boot()
    expect(() => fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/a.js'))).not.toThrow()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(document.getElementById('bundle-heal-msg')).not.toBeNull()
  })

  it('offers a reload instead of doing it while a sheet or a half-filled form is open', async () => {
    fakeWin.__tripsBusy = () => true
    boot()
    fire(failing('SCRIPT', 'https://trips.fontem.ai/assets/a.js'))
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(document.getElementById('bundle-heal-msg')?.textContent).toMatch(/when you have finished/)
  })
})

describe('index.html', () => {
  it('has only inline scripts the Content-Security-Policy plugin will hash (ids present, no inline event handlers)', () => {
    const bodies = inlineScriptBodies(html)
    expect(bodies).toHaveLength(2)
    expect(html).not.toMatch(/\son[a-z]+\s*=\s*"/i)
  })
  it('has both theme colours', () => {
    expect(html).toMatch(/name="theme-color" content="#1b1916" media="\(prefers-color-scheme: dark\)"/)
  })
})
