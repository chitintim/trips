// Hand-rolled service worker (NOT workbox), scoped to /trips/ (rewritten to the build's base). It does two things and nothing else.
//
// 1. The PWA `share_target` POST (UX_REDESIGN.md Part 3 "Ambient AI" #1). The host serves static files only and the manifest's
//    `share_target.method` must be "POST" for Android to hand over files, so a worker has to receive it. Flow: the browser POSTs
//    multipart/form-data to /trips/share-target -> this handler stashes {title, text, url, images: base64} in Cache Storage -> redirects
//    to /trips/share, which reads and clears it (src/pages/SharePage.tsx).
//
// 2. The app opens with no signal. It keeps the FILES of the app (never data: that is src/lib/offline, which knows who is signed in).
//    - The page sends {type: 'KEEP_APP', build} after a trip has been open a few idle seconds, and again until the answer (on the port sent
//      with it) says that this build is complete. The worker fills the cache trips-app-<build> from offline-files.json and stores index.html
//      LAST: a cache without index.html is not complete and is never used. What the cache already holds is not fetched again, so a worker that
//      was stopped half way carries on, and a file the phone has since dropped is put back. Older complete caches are deleted, keeping the
//      one before.
//    - Pages: network first. Only when the network fails, or has not answered after 4 seconds, index.html from the newest complete cache.
//      Any answer from the server, a 404 included, is passed on as it is (deep links depend on 404.html). So an online start always gets the
//      newest version.
//    - /assets/*: cache first (hashed names, never stale), then network. Nothing else is touched: no other origin, no POST but the share
//      target, never version.json or offline-files.json.
//
// OFF SWITCH: deploy offline-files.json holding {"off": true} (or delete it, so that it is a 404). The next online visit makes the worker
// delete its trips-app-* caches and stop answering. The share target keeps working.
//
// WebKit: a redirected response may not answer a page request (the body is copied into a new one), and iOS can empty part of a cache, so the
// entry file is checked before the kept page is used.

const SHARE_CACHE = 'trips-share-target-v1'
const SHARE_TARGET_PATH = '/trips/share-target'
const SHARE_PAYLOAD_URL = '/trips/__share-payload__'
const SHARE_PAGE_PATH = '/trips/share'

const BASE_PATH = '/trips/'
const APP_PREFIX = 'trips-app-'
const INDEX_PATH = '/trips/index.html'
const FILES_PATH = '/trips/offline-files.json'
const VERSION_PATH = '/trips/version.json'
const ASSETS_PATH = '/trips/assets/'
const PAGE_WAIT_MS = 4000
const KEPT_AT = 'x-trips-kept-at'

// Whether there is a kept copy at all. Once it is known there is none, asset requests are not touched: the browser handles them as if there
// were no worker. Every page request finds out; null (the worker was stopped and started again under an open page) means "look".
// (No look at start-up: WebKit can then miss the message that arrives first.)
let keeping = null
const noteKept = (value) => {
  keeping = value
}

self.addEventListener('install', (event) => {
  // Activate immediately: hashed files never change under an open tab, and pages come from the network first.
  self.skipWaiting()
})

// The page's Reload button (src/lib/appUpdate.ts) sends this if a worker is ever left waiting.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
  if (event.data && event.data.type === 'KEEP_APP') {
    const port = event.ports && event.ports[0]
    event.waitUntil(keepOnce(event.data.build).then((result) => port && port.postMessage(result)))
  }
})

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([self.clients.claim(), appCaches().then((names) => noteKept(names.length > 0), () => {})]))
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method === 'GET') {
    if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE_PATH) || url.pathname === FILES_PATH || url.pathname === VERSION_PATH) return
    if (event.request.mode === 'navigate') event.respondWith(page(event))
    else if (keeping !== false && url.pathname.startsWith(ASSETS_PATH)) event.respondWith(asset(event.request))
    return
  }
  if (event.request.method !== 'POST' || url.pathname !== SHARE_TARGET_PATH) return

  event.respondWith(
    (async () => {
      // Only a share the person started on this device (the OS share sheet) may leave something behind. A form
      // posted by another website is dropped: nothing is stored, and the page just says nothing was shared.
      if (!isOwnShare(event.request)) return Response.redirect(SHARE_PAGE_PATH, 303)
      try {
        const formData = await event.request.formData()
        if (!formLooksLikeShare(formData)) return Response.redirect(SHARE_PAGE_PATH, 303)
        const title = formData.get('title')
        const text = formData.get('text')
        const sharedUrl = formData.get('url')
        const images = []
        for (const value of formData.getAll('images')) {
          if (value instanceof File && value.size > 0) {
            const base64 = await fileToBase64(value)
            images.push({ base64, media_type: value.type || 'image/jpeg', name: value.name })
          }
        }

        const payload = {
          title: typeof title === 'string' ? title : null,
          text: typeof text === 'string' ? text : null,
          url: typeof sharedUrl === 'string' ? sharedUrl : null,
          images,
          received_at: new Date().toISOString(),
        }

        const cache = await caches.open(SHARE_CACHE)
        await cache.put(SHARE_PAYLOAD_URL, new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } }))
      } catch (err) {
        // Never let a malformed share payload break the redirect -- /share
        // just finds no cached payload and shows its own "nothing shared"
        // empty state instead of the user's OS-level share sheet erroring.
        console.error('[sw] share_target handling failed', err)
      }

      return Response.redirect(SHARE_PAGE_PATH, 303)
    })()
  )
})

/**
 * Whether this share POST may be stored. Fails SAFE in both directions: it never turns away the real share from the installed app, and it
 * refuses a post that clearly comes from another website.
 *
 * What IS checked (each only when the browser gives the worker the value; a missing value never refuses):
 *  1. Origin: an explicit Origin that is not this site's own is refused. "null" or absent is not a foreign origin (the OS share sheet sends none).
 *  2. Sec-Fetch-Site: "cross-site" and "same-site" are refused; "none" (share sheet / address bar) and "same-origin" pass. Browsers may not
 *     expose this header to a service worker at all (it is a forbidden header name), in which case this step is skipped.
 *  3. Referrer (request.referrer): when it is a real URL on another origin the post is refused. An empty referrer (the share sheet) passes, and
 *     so does the worker's own "about:client" value.
 *  4. Shape of the form (in the handler, see formLooksLikeShare): only the fields the manifest declares (title, text, url, images) are accepted.
 *
 * What is NOT checked: a foreign page that strips its own Origin and Referrer, and posts only those four fields, cannot be told apart from the
 * share sheet by anything the worker can see. That is acceptable because storing a share is harmless: nothing is read, uploaded or sent until
 * the person looks at /share and taps (see src/pages/SharePage.tsx). That tap is the real protection.
 */
function isOwnShare(request) {
  const origin = request.headers.get('Origin')
  if (origin && origin !== 'null' && origin !== self.location.origin) return false
  const site = request.headers.get('Sec-Fetch-Site')
  if (site && site !== 'none' && site !== 'same-origin') return false
  const referrer = request.referrer
  if (referrer && referrer !== 'about:client') {
    try {
      if (new URL(referrer).origin !== self.location.origin) return false
    } catch (err) {
      /* an unreadable referrer proves nothing: not a reason to refuse */
    }
  }
  return true
}

/** The manifest's share_target declares exactly these fields; a form with others is not the OS share sheet's. */
function formLooksLikeShare(formData) {
  for (const key of formData.keys()) {
    if (key !== 'title' && key !== 'text' && key !== 'url' && key !== 'images') return false
  }
  return true
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = /** @type {string} */ (reader.result)
      // Strip the "data:<mime>;base64," prefix -- callers only want the payload.
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// --- the app without signal -------------------------------------------------------------------------------------------------------------

async function appCaches() {
  return (await caches.keys()).filter((name) => name.startsWith(APP_PREFIX))
}

async function deleteAppCaches() {
  noteKept(false)
  await Promise.all((await appCaches()).map((name) => caches.delete(name)))
}

/** The list of files of the deployed build, {off: true}, or null when it cannot be read (no signal, a garbled answer). */
async function readFilesList() {
  try {
    const res = await fetch(FILES_PATH, { cache: 'no-store' })
    if (res.status === 404) return { off: true }
    if (!res.ok) return null
    const list = await res.json()
    return list && (list.off === true || Array.isArray(list.files)) ? list : null
  } catch (err) {
    return null
  }
}

async function obeyOffSwitch() {
  if (!(await appCaches()).length) return
  const list = await readFilesList()
  if (list && list.off) await deleteAppCaches()
}

/** A copy that may answer anything: a redirected response may not answer a page request. */
async function copyOf(res, extra) {
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(extra || {})) headers.set(k, v)
  return new Response(await res.blob(), { status: 200, headers })
}

/** One run per build at a time: a page that asks again while one is under way is answered by it. */
const runs = new Map()

function keepOnce(build) {
  let run = runs.get(build)
  if (!run) {
    run = keepAndSay(build).finally(() => runs.delete(build))
    runs.set(build, run)
  }
  return run
}

/** The answer the page gets: {type: 'KEPT', build, complete, off?}. */
async function keepAndSay(build) {
  const said = { type: 'KEPT', build, complete: false }
  const list = await readFilesList()
  try {
    if (list && list.off) {
      await deleteAppCaches()
      return { ...said, off: true }
    }
    // A newer deploy came in between: its own page asks for it.
    if (list && list.build === build && list.entry) await keepApp(list)
  } catch (err) {
    console.warn('[sw] could not keep the app', err)
  }
  return { ...said, complete: await holds(APP_PREFIX + build, list && list.build === build ? list.files : []).catch(() => false) }
}

/** The page, its entry file and every listed file are there. */
async function holds(name, files) {
  if (!(await keptPageIn(name))) return false
  for (const file of files) if (!(await kept(name, BASE_PATH + file))) return false
  return true
}

async function keepApp(list) {
  const name = APP_PREFIX + list.build
  const cache = await caches.open(name)
  const queue = list.files.slice()
  const worker = async () => {
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      const path = BASE_PATH + file
      const hashed = path.startsWith(ASSETS_PATH)
      // This cache is this build's alone, so what it holds is not fetched again.
      if (await cache.match(path, { ignoreVary: true })) continue
      const before = hashed ? await caches.match(path, { ignoreVary: true }) : undefined
      const res = before || (await fetch(path, hashed ? {} : { cache: 'reload' }))
      if (!res.ok) throw new Error('could not fetch ' + path)
      await cache.put(path, await copyOf(res))
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])

  const res = await fetch(INDEX_PATH, { cache: 'reload' })
  if (!res.ok) throw new Error('could not fetch the page')
  const html = await res.text()
  // A page from another build (a stale host, a deploy half way) must not complete this cache.
  if (!html.includes(list.entry)) return
  await cache.put(INDEX_PATH, new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', [KEPT_AT]: String(Date.now()) } }))
  noteKept(true)

  const complete = []
  for (const other of await appCaches()) {
    if (other === name) continue
    const index = await kept(other, INDEX_PATH)
    if (index) complete.push({ name: other, at: Number(index.headers.get(KEPT_AT)) || 0 })
    else await caches.delete(other)
  }
  complete.sort((a, b) => b.at - a.at)
  await Promise.all(complete.slice(1).map((c) => caches.delete(c.name)))
}

/** A match in one kept cache. Never `caches.open` to read: that would bring back a cache that signing out deleted a moment ago. */
const kept = (name, request) => caches.match(request, { cacheName: name, ignoreVary: true })

/** The page of a complete cache (its entry file is still there: iOS can empty part of a cache), or null. */
async function keptPageIn(name) {
  const res = await kept(name, INDEX_PATH)
  if (!res) return null
  const html = await res.clone().text()
  const entry = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)
  if (!entry || !(await kept(name, entry[1]))) return null
  return { html, at: Number(res.headers.get(KEPT_AT)) || 0 }
}

/** The newest complete copy, marked so that the app knows the server did not answer and need not be waited for. */
async function keptPage() {
  let newest = null
  for (const name of await appCaches()) {
    const found = await keptPageIn(name)
    if (found && (!newest || found.at > newest.at)) newest = found
  }
  if (!newest) return null
  // Its files are asked for next.
  noteKept(true)
  return new Response(newest.html.replace('<head>', '<head><meta name="trips-kept-page" content="1">'), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

async function page(event) {
  const network = fetch(event.request).then(async (res) => (res.redirected ? new Response(await res.blob(), { status: res.status, headers: res.headers }) : res))
  let timer
  const waited = new Promise((resolve) => {
    timer = setTimeout(() => resolve('slow'), PAGE_WAIT_MS)
  })
  const first = await Promise.race([network.catch(() => 'failed'), waited])
  clearTimeout(timer)
  if (first !== 'slow' && first !== 'failed') {
    // Known before the page's scripts are asked for.
    noteKept((await appCaches().catch(() => [])).length > 0)
    event.waitUntil(obeyOffSwitch().catch(() => {}))
    return first
  }
  const copy = await keptPage().catch(() => null)
  // Nothing kept: the server's answer, however late, or the browser's own page.
  return copy || network
}

async function asset(request) {
  try {
    // Across all caches (only the app's hold /assets/), by no name: naming one that signing out is deleting can bring it back empty.
    const hit = await caches.match(request, { ignoreVary: true })
    if (hit) return hit
  } catch (err) {
    /* Cache Storage unavailable: the network answers */
  }
  return fetch(request)
}
