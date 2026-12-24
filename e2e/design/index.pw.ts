/**
 * The capture's lists and its folder: what wanted.ts asks for is in screens.ts, numbers are fixed, and a partial run after a full one leaves a
 * complete index. Runs with the browser tests; no page is opened.
 */
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '../support/test'
import { forget, folderProblems, isPartial, listProblems, readIndex, startFolders, type Listed } from './folder'
import { SCREENS } from './screens'
import { ORPHAN_STEPS } from './states'
import { COVERED, EARLIER, WANTED, numberOf } from './wanted'

// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test.beforeEach(({}, info) => test.skip(info.project.name !== 'chromium-phone', 'files only'))

test('every entry of wanted.ts is a screen, under its fixed number, and every earlier screen is still one', () => {
  expect(new Set(WANTED.map((w) => w.id)).size, 'ids are used once').toBe(WANTED.length)
  expect(new Set(SCREENS.map((s) => s.nn)).size, 'numbers are used once').toBe(SCREENS.length)
  expect(Object.keys(COVERED).map(Number).filter((n) => !EARLIER.includes(n)), 'words asked of a screen that is not there').toEqual([])
  expect(ORPHAN_STEPS(), 'steps with no entry').toEqual([])
  const asked = [...EARLIER, ...WANTED.flatMap((w, i) => (w.impossible ? [] : [numberOf(i)]))]
  expect([...SCREENS.map((s) => s.nn)].sort((a, b) => a - b)).toEqual(asked)
  for (const [i, w] of WANTED.entries()) {
    const screen = SCREENS.find((s) => s.nn === numberOf(i))
    if (w.impossible) expect(screen).toBeUndefined()
    else expect([`${screen!.screen}-${screen!.state}`, screen!.viewer, screen!.url]).toEqual([w.id, w.viewer, w.url])
  }
})

test('a partial run is told from a full one', () => {
  const run = (...args: string[]) => isPartial(['node', 'playwright', 'test', ...args])
  expect(run('-c', 'playwright.design.config.ts', '--output', '/tmp/x')).toBe(false)
  expect(run('-c', 'playwright.design.config.ts', '-g', '149-')).toBe(true)
  expect(run('--project=iphone-light')).toBe(true)
  expect(run('e2e/design/capture.spec.ts:12')).toBe(true)
  expect(isPartial(['node', 'playwright', 'test'], { DESIGN_ADD: '1' })).toBe(true)
})

// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test('a partial run after a full one adds to it and leaves a complete index; a stray or missing picture is found', ({}, info) => {
  const out = info.outputPath('design')
  const shots = path.join(out, 'shots')
  const screens: Listed[] = [
    { nn: 1, screen: 'a', state: 'x', viewer: 'participant' },
    { nn: 2, screen: 'b', state: 'y', viewer: 'organiser' },
  ]
  const shoot = (id: string, kinds: string[] = ['viewport']) => {
    for (const profile of ['iphone-light', 'iphone-dark']) {
      const base = `${id}--${profile}`
      forget(shots, base)
      const entries = kinds.map((kind) => ({ file: `${base}${kind === 'viewport' ? '' : `--${kind}`}.png`, kind, profile, colourScheme: 'light' }))
      for (const e of entries) fs.writeFileSync(path.join(shots, e.file), 'png')
      fs.writeFileSync(path.join(shots, '.index', `${base}.json`), JSON.stringify(entries))
    }
  }
  startFolders(out, false)
  shoot('01-a-x--participant', ['viewport', 'end'])
  shoot('02-b-y--organiser')
  expect(listProblems(screens, readIndex(shots))).toEqual([])
  expect(folderProblems(shots, readIndex(shots))).toEqual([])

  startFolders(out, true)
  shoot('01-a-x--participant')
  expect(readIndex(shots).map((e) => e.file)).toEqual(['01-a-x--participant--iphone-dark.png', '01-a-x--participant--iphone-light.png', '02-b-y--organiser--iphone-dark.png', '02-b-y--organiser--iphone-light.png'])
  expect(folderProblems(shots, readIndex(shots))).toEqual([])
  expect(listProblems(screens, readIndex(shots))).toEqual([])

  fs.writeFileSync(path.join(shots, 'stray.png'), 'png')
  fs.rmSync(path.join(shots, '02-b-y--organiser--iphone-light.png'))
  expect(folderProblems(shots, readIndex(shots))).toEqual(['not in the index: stray.png', 'in the index but not in the folder: 02-b-y--organiser--iphone-light.png'])
  expect(listProblems([...screens, { nn: 3, screen: 'c', state: 'z', viewer: 'participant' }], readIndex(shots))).toHaveLength(2)
})
