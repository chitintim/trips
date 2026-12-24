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

describe('design check, the --next rules', () => {
  const next = (text: string, file = 'x.tsx') => checkText(text, file, { next: true }).map((h) => h.rule)

  it('changes nothing without --next', () => {
    expect(rules(`<div className="space-y-1 opacity-50"><label><input type="checkbox" /></label> a · b</div>`)).toEqual([])
  })
  it('faded: no control is drawn by fading it', () => {
    expect(next(`<p className="disabled:opacity-50">x</p>`)).toEqual(['faded'])
    expect(next(`<p className="opacity-40">x</p>`)).toEqual(['faded'])
    expect(next(`<p className="opacity-50">x</p>`, 'src/components/ui/Avatar/Avatar.tsx')).toEqual([])
    expect(next(`<p className="opacity-50">x</p> // design-ok: a spinner's ring`)).toEqual([])
    expect(next(`<circle className="opacity-25" />`)).toEqual([])
  })
  it('tight: 4px beside a thing to tap, but not between words', () => {
    expect(next(`<div className="space-y-1">\n  <Button variant="quiet">A</Button>\n</div>`)).toEqual(['tight'])
    expect(next(`<div className="flex gap-1">{open && <a href="/x">A</a>}</div>`)).toEqual(['tight'])
    expect(next(`<div className="space-y-1">{all.map((x) => <label key={x}>{x}</label>)}</div>`)).toEqual(['tight'])
    expect(next(`<div className="space-y-1"><p>One</p><p>Two</p></div>`)).toEqual([])
    expect(next(`<div className="space-y-1"><div><Button variant="quiet">A</Button></div></div>`)).toEqual([])
    expect(next(`<div className="space-y-2"><Button variant="quiet">A</Button></div>`)).toEqual([])
  })
  it('raw-check: tick boxes and radios come from CheckRow', () => {
    expect(next(`<input\n  type="radio"\n  checked\n/>`)).toEqual(['raw-check'])
    expect(next(`<input type="checkbox" />`, 'src/components/ui/CheckRow/CheckRow.tsx')).toEqual([])
    expect(next(`<input type="text" />`)).toEqual([])
  })
  it('dot: a " · " reaches the screen only through MetaText', () => {
    expect(next(`<p>Flight · Tokyo</p>`)).toEqual(['dot'])
    expect(next(`<p>{a} · {b}</p>`)).toEqual(['dot'])
    expect(next(`<MetaText parts={[<b>a</b>, 'b · c']} />`)).toEqual([])
    expect(next(`const meta = 'a · b'`)).toEqual([])
  })
  it('sheet-edge: a sheet bleeds in px', () => {
    expect(next(`<Modal isOpen><div className="-mx-4">x</div></Modal>`)).toEqual(['sheet-edge'])
    expect(next(`<Modal isOpen><div className="-mx-[16px]">x</div></Modal>`)).toEqual([])
    expect(next(`<div className="-mx-4">x</div>`)).toEqual([])
  })
  it('small-dot: no spot of colour that says nothing', () => {
    expect(next(`<span className="h-2 w-2 rounded-full bg-[var(--danger)]" />`)).toEqual(['small-dot'])
    expect(next(`<span className="rounded-full bg-[var(--text-warn)] size-2" />`)).toEqual(['small-dot'])
    expect(next(`<span className="h-8 bg-[var(--danger)]" />`)).toEqual([])
  })
  it('is-error: only loadView reads a query\'s error flag', () => {
    expect(next(`const { data, isError } = useThing()`)).toEqual(['is-error'])
    expect(next(`if (q.isError) return null`)).toEqual(['is-error'])
    expect(next(`if (q.isError) return null`, 'src/lib/queries/loadView.ts')).toEqual([])
    expect(next(`if (isErrorLike(x)) return null`)).toEqual([])
  })
})
