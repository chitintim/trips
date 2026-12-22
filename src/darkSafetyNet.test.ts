// The dark-mode safety net is unlayered, so it would beat an intentional `dark:` colour unless each rule steps aside for it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('dark-mode safety net (index.css)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
  const rules = css.split('\n').filter((l) => /:root(:not\(\.light\)|\.dark) :is\(\./.test(l))
  it('every rule leaves an element with its own dark: colour alone', () => {
    expect(rules).toHaveLength(24)
    for (const rule of rules) {
      const kind = /:is\(\.(bg|border|text)-/.exec(rule)![1]
      expect(rule).toContain(`):not([class*="dark:${kind}-"])`)
    }
  })
})
