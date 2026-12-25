import { describe, it, expect } from 'vitest'
import { ingestFailureReason } from './ingestError'

const httpError = (status: number, body: unknown) => Object.assign(new Error('Edge Function returned a non-2xx status code'), { name: 'FunctionsHttpError', context: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }) })

describe('ingestFailureReason', () => {
  it("reads the function's plain sentence from a non-2xx response", async () => {
    expect(await ingestFailureReason(httpError(422, { success: false, error: "Couldn't read that page", message: "Couldn't read that page", code: 'unreadable' }))).toBe("Couldn't read that page")
    expect(await ingestFailureReason(httpError(429, { success: false, error: "You've reached today's limit for reading links and photos. Try again tomorrow, or add it by hand.", code: 'rate_limited' }))).toContain("today's limit")
    expect(await ingestFailureReason(httpError(401, { success: false, error: 'Please sign in again.' }))).toBe('Please sign in again.')
  })
  it('prefers message, falls back to error, and ignores a body with neither', async () => {
    expect(await ingestFailureReason(httpError(400, { message: 'The first one.', error: 'The other one.' }))).toBe('The first one.')
    expect(await ingestFailureReason(httpError(400, { error: 'The other one.' }))).toBe('The other one.')
    // a server's one word is not a reason to show
    expect(await ingestFailureReason(httpError(400, { error: 'refused' }))).toBeNull()
    expect(await ingestFailureReason(httpError(500, { success: false }))).toBeNull()
  })
  it('shows nothing when the body is not ours: not JSON, too long, or not text', async () => {
    expect(await ingestFailureReason(httpError(502, '<html>Bad gateway</html>'))).toBeNull()
    expect(await ingestFailureReason(httpError(500, { error: 'x'.repeat(500) }))).toBeNull()
    expect(await ingestFailureReason(httpError(500, { error: { nested: true } }))).toBeNull()
  })
  it("uses an Error thrown from the function's own success:false body; ignores network errors and other values", async () => {
    expect(await ingestFailureReason(new Error('Could not process what you shared'))).toBe('Could not process what you shared')
    expect(await ingestFailureReason(new TypeError('Failed to fetch'))).toBeNull()
    expect(await ingestFailureReason(null)).toBeNull()
    expect(await ingestFailureReason('boom')).toBeNull()
    expect(await ingestFailureReason({})).toBeNull()
  })
})
