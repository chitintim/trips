// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isSiteReachable, rearmChunkReload, reloadForNewVersion } from './chunkRecovery'
import { markUnsaved } from './unfinishedWork'

beforeEach(() => { rearmChunkReload() })

describe('reloadForNewVersion', () => {
  it('reloads once when the server answers', async () => {
    const reload = vi.fn()
    await reloadForNewVersion(reload, async () => true)
    await reloadForNewVersion(reload, async () => true)
    expect(reload).toHaveBeenCalledTimes(1)
    rearmChunkReload()
    await reloadForNewVersion(reload, async () => true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('does nothing when index.html has already refreshed, or is refreshing, for the same broken file', async () => {
    const reload = vi.fn()
    sessionStorage.setItem('bundle-heal-at', String(Date.now() - 5_000))
    await reloadForNewVersion(reload, async () => true)
    rearmChunkReload()
    ;(window as Window & { __tripsRefreshing?: boolean }).__tripsRefreshing = true
    await reloadForNewVersion(reload, async () => true)
    expect(reload).not.toHaveBeenCalled()
  })

  it('offers a reload instead while a form holds unsaved changes', async () => {
    const reload = vi.fn()
    const offer = vi.fn()
    ;(window as Window & { __tripsOfferReload?: () => void }).__tripsOfferReload = offer
    const release = markUnsaved()
    await reloadForNewVersion(reload, async () => true)
    expect(reload).not.toHaveBeenCalled()
    expect(offer).toHaveBeenCalledTimes(1)
    release()
    await reloadForNewVersion(reload, async () => true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('never reloads when the server cannot be reached', async () => {
    const reload = vi.fn()
    await reloadForNewVersion(reload, async () => false)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('isSiteReachable', () => {
  it('is false for a network failure or an offline phone, true for an answer', async () => {
    expect(await isSiteReachable((async () => new Response('')) as typeof fetch)).toBe(true)
    expect(await isSiteReachable((async () => { throw new TypeError('Failed to fetch') }) as typeof fetch)).toBe(false)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const fetcher = vi.fn()
    expect(await isSiteReachable(fetcher as unknown as typeof fetch)).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
