// The job as it is configured in production: productionDeps() with its own options and its own email sender, the environment stubbed the way the
// edge runtime provides it, and the provider's HTTP call captured. The other engine tests override the unsubscribe options, so only this one sees
// whether the real configuration puts the stop link and the List-Unsubscribe header on an email.
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1'
import { verifyUnsubscribeToken } from '../_shared/unsubscribeToken.ts'
import { handleRequest, productionDeps } from './handler.ts'
import { SAM, world } from './scenario.ts'

const SECRET = 's'.repeat(64)
const ENV: Record<string, string> = {
  SUPABASE_URL: 'https://abcdefgh.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  SUPABASE_ANON_KEY: 'anon-key',
  UNSUBSCRIBE_SECRET: SECRET,
  RESEND_API_KEY: 're_test',
  APP_BASE_URL: 'https://trips.example',
}

interface Mail { to: string[]; text: string; html: string; headers?: Record<string, string> }

async function runProduction(env: Record<string, string>, afterDeps: () => void = () => {}): Promise<{ result: Record<string, unknown>; mails: Mail[] }> {
  const realGet = Deno.env.get
  const realFetch = globalThis.fetch
  const realWarn = console.warn
  const mails: Mail[] = []
  Deno.env.get = (name: string) => env[name]
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    assertEquals(String(input), 'https://api.resend.com/emails')
    mails.push(JSON.parse(init?.body as string) as Mail)
    return Promise.resolve(new Response(JSON.stringify({ id: 'm1' }), { status: 200 }))
  }
  console.warn = () => {}
  try {
    const w = world()
    const deps = { ...productionDeps(), db: w.db, now: () => w.clock.now }
    afterDeps()
    const res = await handleRequest(new Request('https://abcdefgh.supabase.co/functions/v1/auto-chase', { method: 'POST', headers: { authorization: 'Bearer service-key' }, body: '{}' }), deps)
    assertEquals(res.status, 200)
    return { result: await res.json(), mails }
  } finally {
    Deno.env.get = realGet
    globalThis.fetch = realFetch
    console.warn = realWarn
  }
}

Deno.test('production configuration: the reminder email carries the one-click header and the app page links', async () => {
  const { result, mails } = await runProduction(ENV)
  assertEquals(mails.length, 1)
  assertEquals(result.unsubscribe_links_available, true)
  const [mail] = mails
  const header = mail.headers?.['List-Unsubscribe'] ?? ''
  assertMatch(header, /^<https:\/\/abcdefgh\.supabase\.co\/functions\/v1\/email-unsubscribe\?t=[\w-]+\.[\w-]+>$/)
  assertEquals(mail.headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  const token = header.slice(header.indexOf('?t=') + 3, -1)
  assertEquals((await verifyUnsubscribeToken(token, SECRET))?.userId, SAM)
  const footer = `https://trips.example/unsubscribe#t=${token}`
  assert(mail.text.includes(`Stop all reminder emails: ${footer}`))
  assert(mail.html.includes(`href="${footer}"`))
  assert(mail.html.includes('Stop emails from this trip'))
})

Deno.test('production configuration without the secret (or the project address): the email still goes, without header or links, and the run says so', async () => {
  for (const missing of ['UNSUBSCRIBE_SECRET', 'SUPABASE_URL']) {
    const env = { ...ENV }
    delete env[missing]
    const { result, mails } = missing === 'SUPABASE_URL' ? await runWithoutProjectAddress(env) : await runProduction(env)
    assertEquals(mails.length, 1, missing)
    assertEquals(result.unsubscribe_links_available, false, missing)
    assertEquals(mails[0].headers, undefined, missing)
    assert(!mails[0].text.includes('/unsubscribe#t='), missing)
    assert(!mails[0].html.includes('/unsubscribe#t='), missing)
  }
})

/** SUPABASE_URL is needed to build the database client, so it is taken away only after productionDeps() has run. */
function runWithoutProjectAddress(env: Record<string, string>) {
  const live: Record<string, string> = { ...env, SUPABASE_URL: ENV.SUPABASE_URL }
  return runProduction(live, () => delete live.SUPABASE_URL)
}
