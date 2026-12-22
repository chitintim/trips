import { describe, expect, it } from 'vitest'
import { checkText } from '../../scripts/check-design.mjs'

const rules = (text: string, file?: string) => checkText(text, file).map((h) => h.rule)

describe('design check', () => {
  it('finds what the design system does not allow', () => {
    expect(rules(`<p className="text-sm">x</p>`)).toEqual(['size'])
    expect(rules(`<p className="text-[11px]">x</p>`)).toEqual(['size'])
    expect(rules(`<p className="text-accent-700">x</p>`)).toEqual(['palette'])
    expect(rules(`<p style={{ color: '#ff0000' }}>x</p>`)).toEqual(['hex'])
    expect(rules(`<span>🧾</span>`)).toEqual(['emoji'])
    expect(rules(`<Button>A</Button>\n<Button variant="primary">B</Button>`)).toEqual(['one-primary'])
  })
  it('finds cut text, odd weights and spread capitals', () => {
    expect(rules(`<p className="truncate">x</p>`)).toEqual(['cut'])
    expect(rules(`<p className="line-clamp-2">x</p>`)).toEqual(['cut'])
    expect(rules(`<p className="font-extrabold tracking-wider">x</p>`)).toEqual(['capitals', 'weight'])
    expect(rules(`const truncate = (s: string) => s\nexport { truncate }`)).toEqual([])
  })
  it('accepts the design system', () => {
    expect(rules(`<p className="rounded-card p-4 text-meta text-[var(--text-muted)]">x</p>`)).toEqual([])
    expect(rules(`<Button onClick={() => go()}>A</Button>\n<Button variant="secondary">B</Button>`)).toEqual([])
    expect(rules(`<b>#12 in the queue</b>\nconst a = 'q#abc'`)).toEqual([])
  })
  it('lets a line or a file say why it is right', () => {
    expect(rules(`<span>🧾</span> // design-ok: quoted from a person`)).toEqual([])
    expect(rules(`// one-primary: one per step\n<Button>A</Button>\n<Button>B</Button>`)).toEqual([])
  })
})
