import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { BLOCKED_MESSAGE, type DeleteDeps, filesToRemove, handleDeletion, PARTIAL_MESSAGE, type RunResult } from './handler.ts'

const ME = '00000000-0000-0000-0000-000000000001'
const OTHER = '00000000-0000-0000-0000-000000000002'
const YES = { action: 'delete_me', confirm: 'delete my account' }

function fake(opts: { run?: RunResult; admin?: boolean; fail?: 'run' | 'list' | 'remove' | 'auth'; files?: Record<string, string[]> } = {}) {
  const log: string[] = []
  const step = (name: string, at: string) => {
    log.push(name)
    if (opts.fail === at) throw new Error(`${at} broke`)
  }
  const deps: DeleteDeps = {
    isAdmin: () => Promise.resolve(!!opts.admin),
    runDelete: async (t, a) => {
      step(`rpc ${t} by ${a}`, 'run')
      return opts.run ?? { ok: true, already: false, kept_receipts: [] }
    },
    listFiles: async (b, f) => {
      step(`list ${b}/${f}`, 'list')
      return opts.files?.[b] ?? []
    },
    removeFiles: async (b, p) => {
      step(`remove ${b} ${p.join(',')}`, 'remove')
    },
    deleteAuthUser: async (u) => {
      step(`auth ${u}`, 'auth')
    },
  }
  return { deps, log }
}

Deno.test('order: database first, then files, then the sign-in account', async () => {
  const f = fake({ run: { ok: true, kept_receipts: [`${ME}/keep.jpg`] }, files: { avatars: ['avatar.jpg'], receipts: ['keep.jpg', 'gone.jpg'] } })
  const out = await handleDeletion(f.deps, ME, YES)
  assertEquals(out, { status: 200, body: { success: true, already: false, files_removed: 2 } })
  assertEquals(f.log, [`rpc ${ME} by ${ME}`, `list avatars/${ME}`, `remove avatars ${ME}/avatar.jpg`, `list receipts/${ME}`, `remove receipts ${ME}/gone.jpg`, `auth ${ME}`])
})

Deno.test('a refusal leaves everything else alone and never deletes the sign-in account', async () => {
  const blockers = [{ kind: 'balance', trip_name: 'Japow 2027', amount_minor: -1200, currency: 'GBP' }]
  const f = fake({ run: { ok: false, blockers } })
  assertEquals(await handleDeletion(f.deps, ME, YES), { status: 409, body: { success: false, error: BLOCKED_MESSAGE, blockers } })
  assertEquals(f.log, [`rpc ${ME} by ${ME}`])
})

Deno.test('a failed database step never reaches files or the sign-in account', async () => {
  const f = fake({ fail: 'run' })
  await assertRejects(() => handleDeletion(f.deps, ME, YES))
  assertEquals(f.log, [`rpc ${ME} by ${ME}`])
})

for (const at of ['list', 'remove', 'auth'] as const) {
  Deno.test(`a failure at "${at}" says so and a second press finishes`, async () => {
    const first = fake({ fail: at, files: { avatars: ['avatar.jpg'] } })
    assertEquals(await handleDeletion(first.deps, ME, YES), { status: 502, body: { success: false, error: PARTIAL_MESSAGE, code: 'partial' } })
    if (at !== 'auth') assertEquals(first.log.some((l) => l.startsWith('auth ')), false)
    const second = fake({ run: { ok: true, already: true, kept_receipts: [] } })
    assertEquals((await handleDeletion(second.deps, ME, YES)).status, 200)
    assertEquals(second.log.at(-1), `auth ${ME}`)
  })
}

Deno.test('the confirmation phrase is required, and nothing runs without it', async () => {
  const f = fake()
  await assertRejects(() => handleDeletion(f.deps, ME, { action: 'delete_me', confirm: 'yes' }), Error, 'delete my account')
  await assertRejects(() => handleDeletion(f.deps, ME, null))
  assertEquals(f.log, [])
})

Deno.test('delete_me ignores a user id in the request', async () => {
  const f = fake()
  await handleDeletion(f.deps, ME, { ...YES, userId: OTHER })
  assertEquals(f.log[0], `rpc ${ME} by ${ME}`)
})

Deno.test('removing a test account needs the site admin', async () => {
  const req = { action: 'remove_test_account', userId: OTHER, confirm: 'delete my account' }
  const no = fake()
  await assertRejects(() => handleDeletion(no.deps, ME, req), Error, 'Site admin')
  assertEquals(no.log, [])
  const yes = fake({ admin: true })
  assertEquals((await handleDeletion(yes.deps, ME, req)).status, 200)
  assertEquals(yes.log[0], `rpc ${OTHER} by ${ME}`)
  assertEquals(yes.log.at(-1), `auth ${OTHER}`)
  await assertRejects(() => handleDeletion(yes.deps, ME, { ...req, userId: ME }))
})

Deno.test('kept receipts match a path or a stored URL', () => {
  assertEquals(filesToRemove('u', ['a.jpg', 'b.jpg', 'c.jpg'], ['u/a.jpg', 'https://x/storage/v1/object/receipts/u/b.jpg?token=1']), ['u/c.jpg'])
})
