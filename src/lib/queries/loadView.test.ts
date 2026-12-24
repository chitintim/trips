import { describe, expect, it } from 'vitest'
import { loadView } from './loadView'

const q = (data: unknown, isError = false, fetchStatus = 'idle') => ({ data, isError, fetchStatus })

describe('loadView: an error only when there is nothing to show', () => {
  it('shows saved data when its refresh failed or is waiting for signal', () => {
    expect(loadView(q([1], true))).toBe('ready')
    expect(loadView(q([1], false, 'paused'))).toBe('ready')
    expect(loadView(q([], true), q({}, true))).toBe('ready')
  })
  it('counts null, zero and an empty string as data', () => {
    expect(loadView(q(null, true), q(0), q(''))).toBe('ready')
  })
  it('fails when something needed has no data and failed or is paused', () => {
    expect(loadView(q(undefined, true))).toBe('failed')
    expect(loadView(q(undefined, false, 'paused'))).toBe('failed')
    expect(loadView(q([1]), q(undefined, true))).toBe('failed')
    // one still loading does not hide one that cannot come
    expect(loadView(q(undefined, false, 'fetching'), q(undefined, true))).toBe('failed')
  })
  it('is loading otherwise', () => {
    expect(loadView(q(undefined, false, 'fetching'))).toBe('loading')
    expect(loadView(q(undefined), q([1]))).toBe('loading')
    expect(loadView({ data: undefined, isError: false })).toBe('loading')
  })
})
