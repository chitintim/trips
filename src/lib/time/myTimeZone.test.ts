import { beforeEach, describe, expect, it, vi } from 'vitest'

const callRpc = vi.fn()
vi.mock('../callRpc', () => ({ callRpc: (...a: unknown[]) => callRpc(...a) }))

import { reportMyTimeZone } from './myTimeZone'

describe('reportMyTimeZone', () => {
  beforeEach(() => callRpc.mockReset())

  it('sends the device zone when it is not stored yet', async () => {
    callRpc.mockResolvedValue({ data: 'Asia/Tokyo', error: null })
    expect(await reportMyTimeZone(null, 'Asia/Tokyo')).toBe(true)
    expect(callRpc).toHaveBeenCalledWith('set_my_time_zone', { p_tz: 'Asia/Tokyo' })
  })
  it('sends it when the stored one is different (the person moved)', async () => {
    callRpc.mockResolvedValue({ data: 'Europe/London', error: null })
    expect(await reportMyTimeZone('Asia/Tokyo', 'Europe/London')).toBe(true)
  })
  it('does nothing when the stored zone already matches', async () => {
    expect(await reportMyTimeZone('Asia/Tokyo', 'Asia/Tokyo')).toBe(false)
    expect(callRpc).not.toHaveBeenCalled()
  })
  it('a refused or failed call is not an error for the caller', async () => {
    callRpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await reportMyTimeZone(null, 'Asia/Tokyo')).toBe(false)
  })
})
