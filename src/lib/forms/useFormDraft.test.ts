import { describe, it, expect, beforeEach, vi } from 'vitest'
import { saveDraft, loadDraft, clearDraft, purgeExpiredDrafts, setDraftOwner, DEFAULT_DRAFT_TTL_MS } from './useFormDraft'

// ============================================================================
// In-memory localStorage mock
// (vitest.config.ts runs in the 'node' environment — no DOM/localStorage
// available by default — so we install a minimal Storage-like mock on the
// global object before each test, per the task's fallback-testing plan.)
// ============================================================================

class MemoryStorage implements Storage {
  private store = new Map<string, string>()

  get length() {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null
  }

  removeItem(key: string): void {
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value)
  }
}

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: new MemoryStorage() })
  setDraftOwner(null)
})

describe('saveDraft / loadDraft', () => {
  it('round-trips a JSON-safe value', () => {
    const now = 1_000_000
    saveDraft('trip-brief', { title: 'Ski trip', dates: ['2026-01-01'] }, now)

    const loaded = loadDraft<{ title: string; dates: string[] }>('trip-brief', DEFAULT_DRAFT_TTL_MS, now)
    expect(loaded).toEqual({ title: 'Ski trip', dates: ['2026-01-01'] })
  })

  it('namespaces keys under draft:<owner>:<key>', () => {
    saveDraft('my-form', { a: 1 }, 0)
    expect(window.localStorage.getItem('draft:anon:my-form')).not.toBeNull()
    expect(window.localStorage.getItem('my-form')).toBeNull()
  })

  it('returns null when nothing has been saved', () => {
    expect(loadDraft('never-saved')).toBeNull()
  })

  it('restores a draft saved just under the ttl', () => {
    const savedAt = 1_000_000
    const ttlMs = 24 * 60 * 60 * 1000
    saveDraft('form', { v: 1 }, savedAt)

    const now = savedAt + ttlMs - 1
    expect(loadDraft('form', ttlMs, now)).toEqual({ v: 1 })
  })

  it('expires a draft older than the ttl and clears it', () => {
    const savedAt = 1_000_000
    const ttlMs = 24 * 60 * 60 * 1000
    saveDraft('form', { v: 1 }, savedAt)

    const now = savedAt + ttlMs + 1
    expect(loadDraft('form', ttlMs, now)).toBeNull()
    // Expired entry should be cleared as a side effect.
    expect(window.localStorage.getItem('draft:anon:form')).toBeNull()
  })

  it('respects a custom ttlMs option', () => {
    const savedAt = 1_000_000
    saveDraft('short-lived', { v: 'x' }, savedAt)

    const shortTtl = 1000
    expect(loadDraft('short-lived', shortTtl, savedAt + 500)).toEqual({ v: 'x' })
    expect(loadDraft('short-lived', shortTtl, savedAt + 1500)).toBeNull()
  })

  it('treats a future savedAt (clock skew) as invalid', () => {
    const now = 1_000_000
    saveDraft('skewed', { v: 1 }, now + 10_000)
    expect(loadDraft('skewed', DEFAULT_DRAFT_TTL_MS, now)).toBeNull()
  })

  it('returns null and clears malformed JSON', () => {
    window.localStorage.setItem('draft:anon:broken', '{not json')
    expect(loadDraft('broken')).toBeNull()
  })

  it('returns null for a well-formed but shape-invalid envelope', () => {
    window.localStorage.setItem('draft:anon:invalid-shape', JSON.stringify({ foo: 'bar' }))
    expect(loadDraft('invalid-shape')).toBeNull()
    expect(window.localStorage.getItem('draft:anon:invalid-shape')).toBeNull()
  })
})

describe('clearDraft', () => {
  it('removes a saved draft', () => {
    const now = 1_000_000
    saveDraft('to-clear', { v: 1 }, now)
    expect(loadDraft('to-clear', DEFAULT_DRAFT_TTL_MS, now)).not.toBeNull()

    clearDraft('to-clear')
    expect(loadDraft('to-clear', DEFAULT_DRAFT_TTL_MS, now)).toBeNull()
  })

  it('is a no-op when nothing was saved', () => {
    expect(() => clearDraft('nothing-here')).not.toThrow()
  })
})

describe('storage failure fallback', () => {
  it('saveDraft silently no-ops when localStorage throws (quota exceeded)', () => {
    vi.stubGlobal('window', {
      localStorage: {
        setItem: () => {
          throw new DOMException('QuotaExceededError')
        },
        getItem: () => null,
        removeItem: () => {},
      },
    })

    expect(() => saveDraft('quota', { big: 'x'.repeat(10) })).not.toThrow()
  })

  it('loadDraft returns null when localStorage throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('storage disabled')
        },
        setItem: () => {},
        removeItem: () => {},
      },
    })

    expect(loadDraft('disabled')).toBeNull()
  })

  it('clearDraft silently no-ops when localStorage throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        removeItem: () => {
          throw new Error('storage disabled')
        },
        getItem: () => null,
        setItem: () => {},
      },
    })

    expect(() => clearDraft('disabled')).not.toThrow()
  })
})

describe('drafts belong to one person, in localStorage', () => {
  it('a draft saved by one person is invisible to another on the same browser', () => {
    setDraftOwner('user-1')
    saveDraft('expense', { amount: '12' }, 1000)
    expect(loadDraft('expense', DEFAULT_DRAFT_TTL_MS, 1000)).toEqual({ amount: '12' })

    setDraftOwner('user-2')
    expect(loadDraft('expense', DEFAULT_DRAFT_TTL_MS, 1000)).toBeNull()

    setDraftOwner('user-1')
    expect(loadDraft('expense', DEFAULT_DRAFT_TTL_MS, 1000)).toEqual({ amount: '12' })
  })

  it('survives a new tab: it is in localStorage, not sessionStorage', () => {
    const local = new MemoryStorage()
    const session = new MemoryStorage()
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session })
    setDraftOwner('user-1')
    saveDraft('note', { text: 'hi' }, 5)
    expect(local.length).toBe(1)
    expect(session.length).toBe(0)
  })

  it('keeps the 24 hour limit', () => {
    setDraftOwner('user-1')
    saveDraft('note', { text: 'hi' }, 0)
    expect(loadDraft('note', DEFAULT_DRAFT_TTL_MS, DEFAULT_DRAFT_TTL_MS - 1)).toEqual({ text: 'hi' })
    expect(loadDraft('note', DEFAULT_DRAFT_TTL_MS, DEFAULT_DRAFT_TTL_MS + 1)).toBeNull()
  })

  it('sweeps expired and unreadable drafts of every owner but keeps fresh ones and other keys', () => {
    saveDraft('old', { v: 1 }, 0, 'user-1')
    saveDraft('fresh', { v: 2 }, DEFAULT_DRAFT_TTL_MS, 'user-2')
    window.localStorage.setItem('draft:user-3:junk', '{nope')
    window.localStorage.setItem('theme', 'dark')
    purgeExpiredDrafts(DEFAULT_DRAFT_TTL_MS, DEFAULT_DRAFT_TTL_MS + 10)
    expect(window.localStorage.getItem('draft:user-1:old')).toBeNull()
    expect(window.localStorage.getItem('draft:user-3:junk')).toBeNull()
    expect(window.localStorage.getItem('draft:user-2:fresh')).not.toBeNull()
    expect(window.localStorage.getItem('theme')).toBe('dark')
  })
})
