import { describe, expect, it, vi } from 'vitest'

vi.mock('./supabase', () => ({ supabase: {} }))

import { checkPdfContents } from './receiptUpload'

const MB = 1024 * 1024
const pdf = (body: string, padding = 0) => new Blob(['%PDF-1.7\n', body, ' '.repeat(padding)], { type: 'application/pdf' })
const tree = (pages: number) => `1 0 obj << /Type /Pages /Count ${pages} >> endobj\n`

describe('checkPdfContents (the scanner’s page and size rules)', () => {
  it('accepts a large PDF whose pages can be counted', async () => {
    expect(await checkPdfContents(pdf(tree(2), 5 * MB))).toEqual({ ok: true })
  })
  it('refuses more than 100 pages', async () => {
    expect(await checkPdfContents(pdf(tree(100)))).toEqual({ ok: true })
    expect(await checkPdfContents(pdf(tree(101)))).toMatchObject({ ok: false })
  })
  it('refuses over 4 MB when the pages cannot be counted', async () => {
    const header = '%PDF-1.7\n'.length
    expect(await checkPdfContents(pdf('', 4 * MB - header))).toEqual({ ok: true })
    expect(await checkPdfContents(pdf('', 4 * MB - header + 1))).toMatchObject({ ok: false })
  })
})
