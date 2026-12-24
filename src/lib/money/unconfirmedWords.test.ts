/**
 * One vocabulary for money that is sent and not confirmed (wording review 164, M3; docs/GLOSSARY.md): the person "sent" it, it is "not confirmed
 * yet", the other person "says they sent you" it. No screen, email or assistant string says it was paid, marked paid or waiting.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOTS = ['src', 'supabase/functions']
const SKIP = /\.test\.|\/testing|invite-signup|features\/expenses\/(editor|claims|my-spending)|database\.types/
const BANNED = /marked (as |a payment as )?paid|marked paid|says they paid you|somebody (says they )?paid you|waiting to be confirmed|waiting for [^'"`]{0,40}to confirm/i

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? (name === 'node_modules' ? [] : files(path)) : /\.tsx?$/.test(path) ? [path] : []
  })

describe('unconfirmed money', () => {
  it('is called one thing everywhere', () => {
    const found: string[] = []
    for (const file of ROOTS.flatMap(files).filter((f) => !SKIP.test(f))) {
      // comments are not words anybody reads
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).split('\n')
      code.forEach((line, i) => {
        const said = line.replace(/(^|\s)\/\/.*$/, '')
        if (BANNED.test(said)) found.push(`${file}:${i + 1} ${said.trim().slice(0, 120)}`)
      })
    }
    expect(found).toEqual([])
  })
})
