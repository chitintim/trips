import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { BLOCKED_MESSAGE, type DeleteDeps, filesToRemove, handleDeletion, NOT_REMOVED_MESSAGE, PARTIAL_MESSAGE, type RunResult, type Step } from './handler.ts'

const ME = '00000000-0000-0000-0000-000000000001'
const OTHER = '00000000-0000-0000-0000-000000000002'
const YES = { action: 'delete_me', confirm: 'delete my account' }

type Point = 'begin' | 'run' | 'list' | 'remove' | 'auth' | 'note'

function fake(opts: { begun?: RunResult; run?: RunResult; admin?: boolean; removed?: boolean; fail?: Point; files?: Record<string, string[]> } = {}) {
  const log: string[] = []
  const step = (name: string, at: Point) => {
    log.push(name)
    if (opts.fail === at) throw new Error(`${at} broke`)
  }
  const deps: DeleteDeps = {
    isAdmin: () => Promise.resolve(!!opts.admin),
    dataRemoved: () => Promise.resolve(!!opts.removed),
    begin: async (t, a) => {
      step(`begin ${t} by ${a}`, 'begin')
      return opts.begun ?? { ok: true }
    },
    runDelete: async (t, a) => {
      step(`rpc ${t} by ${a}`, 'run')
      return opts.run ?? { ok: true, already: false, kept_receipts: [] }
    },
    note: async (_t: string, s: Step, ok: boolean) => step(`note ${s} ${ok}`, 'note'),
    listFiles: async (b, f) => {
      step(`list ${b}/${f}`, 'list')
      return opts.files?.[b] ?? []
    },
    removeFiles: async (b, p) => {
      step(`remove ${b} ${p.join(',')}`, 'remove')
    },
    closeSignIn: async (u) => {
      step(`auth ${u}`, 'auth')
    },
  }
  return { deps, log }
}

Deno.test('order: record, database, files, then the sign-in account, and the record closed', async () => {
  const f = fake({ run: { ok: true, kept_receipts: [`${ME}/keep.jpg`] }, files: { avatars: ['avatar.jpg'], receipts: ['keep.jpg', 'gone.jpg'] } })
  const out = await handleDeletion(f.deps, ME, YES)
  assertEquals(out, { status: 200, body: { success: true, already: false, files_removed: 2 } })
  assertEquals(f.log, [
    `begin ${ME} by ${ME}`,
    `rpc ${ME} by ${ME}`,
    `list avatars/${ME}`,
    `remove avatars ${ME}/avatar.jpg`,
    `list receipts/${ME}`,
    `remove receipts ${ME}/gone.jpg`,
    'note files true',
    `auth ${ME}`,
    'note sign_in true',
  ])
})

Deno.test('a refusal at the start records nothing and touches nothing', async () => {
  const blockers = [{ kind: 'balance', trip_name: 'Japow 2027', amount_minor: -1200, currency: 'GBP' }]
  const f = fake({ begun: { ok: false, blockers } })
  assertEquals(await handleDeletion(f.deps, ME, YES), { status: 409, body: { success: false, error: BLOCKED_MESSAGE, blockers } })
  assertEquals(f.log, [`begin ${ME} by ${ME}`])
})

Deno.test('a refusal by the database step never reaches files or the sign-in account', async () => {
  const f = fake({ run: { ok: false, blockers: [{ kind: 'open_receipt' }] } })
  assertEquals((await handleDeletion(f.deps, ME, YES)).status, 409)
  assertEquals(f.log, [`begin ${ME} by ${ME}`, `rpc ${ME} by ${ME}`, 'note data false'])
})

Deno.test('failing to record the start stops everything', async () => {
  const f = fake({ fail: 'begin' })
  await assertRejects(() => handleDeletion(f.deps, ME, YES))
  assertEquals(f.log, [`begin ${ME} by ${ME}`])
})

Deno.test('a failed database step says nothing was removed, and is recorded', async () => {
  const f = fake({ fail: 'run' })
  assertEquals(await handleDeletion(f.deps, ME, YES), { status: 502, body: { success: false, error: NOT_REMOVED_MESSAGE, code: 'not_started' } })
  assertEquals(f.log, [`begin ${ME} by ${ME}`, `rpc ${ME} by ${ME}`, 'note data false'])
})

for (const [at, step] of [['list', 'files'], ['remove', 'files'], ['auth', 'sign_in']] as const) {
  Deno.test(`a failure at "${at}" is recorded against ${step} and a second press finishes`, async () => {
    const first = fake({ fail: at, files: { avatars: ['avatar.jpg'] } })
    assertEquals(await handleDeletion(first.deps, ME, YES), { status: 502, body: { success: false, error: PARTIAL_MESSAGE, code: 'partial' } })
    assertEquals(first.log.at(-1), `note ${step} false`)
    if (at !== 'auth') assertEquals(first.log.some((l) => l.startsWith('auth ')), false)
    const second = fake({ run: { ok: true, already: true, kept_receipts: [] } })
    assertEquals((await handleDeletion(second.deps, ME, YES)).status, 200)
    assertEquals(second.log.slice(-2), [`auth ${ME}`, 'note sign_in true'])
  })
}

Deno.test('a record that cannot be updated does not undo or stop the deletion', async () => {
  const f = fake({ fail: 'note' })
  assertEquals((await handleDeletion(f.deps, ME, YES)).status, 200)
  assertEquals(f.log.includes(`auth ${ME}`), true)
})

Deno.test('the confirmation phrase is required, and nothing runs without it', async () => {
  const f = fake()
  await assertRejects(() => handleDeletion(f.deps, ME, { action: 'delete_me', confirm: 'yes' }), Error, 'delete my account')
  await assertRejects(() => handleDeletion(f.deps, ME, null))
  assertEquals(f.log, [])
})

Deno.test('delete_me ignores a user id in the request', async () => {
  const f = fake()
  await handleDeletion(f.deps, ME, { ...YES, userId: OTHER })
  assertEquals(f.log[0], `begin ${ME} by ${ME}`)
})

Deno.test('removing a test account needs the site admin', async () => {
  const req = { action: 'remove_test_account', userId: OTHER, confirm: 'delete my account' }
  const no = fake()
  await assertRejects(() => handleDeletion(no.deps, ME, req), Error, 'Site admin')
  assertEquals(no.log, [])
  const yes = fake({ admin: true })
  assertEquals((await handleDeletion(yes.deps, ME, req)).status, 200)
  assertEquals(yes.log[0], `begin ${OTHER} by ${ME}`)
  assertEquals(yes.log.includes(`auth ${OTHER}`), true)
  await assertRejects(() => handleDeletion(yes.deps, ME, { ...req, userId: ME }))
})

Deno.test('the admin finishes a half-done deletion, and only a half-done one', async () => {
  const req = { action: 'resume_deletion', userId: OTHER, confirm: 'delete my account' }
  const notAdmin = fake({ removed: true })
  await assertRejects(() => handleDeletion(notAdmin.deps, ME, req), Error, 'Site admin')
  const untouched = fake({ admin: true, removed: false })
  await assertRejects(() => handleDeletion(untouched.deps, ME, req), Error, 'nothing to finish')
  assertEquals(untouched.log, [])
  const half = fake({ admin: true, removed: true, run: { ok: true, already: true, kept_receipts: [] } })
  assertEquals((await handleDeletion(half.deps, ME, req)).status, 200)
  assertEquals(half.log.slice(-2), [`auth ${OTHER}`, 'note sign_in true'])
})

Deno.test('kept receipts match a path or a stored URL', () => {
  assertEquals(filesToRemove('u', ['a.jpg', 'b.jpg', 'c.jpg'], ['u/a.jpg', 'https://x/storage/v1/object/receipts/u/b.jpg?token=1']), ['u/c.jpg'])
})
