/**
 * The two servers of the offline pass, with a switch for how they behave:
 *   - 'up': the app is served the way the real host does it (404.html for a deep link), and the API answers from the shared mock;
 *   - 'stopped': neither port is listening (a phone that claims to be online and reaches nothing);
 *   - 'silent': connections are accepted and nothing is ever answered.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import process from 'node:process'
import type { Request, Route } from '@playwright/test'
import { MockBackend } from '../support/mock'
import { SUPABASE_URL } from '../support/env'
import { API_PORT, APP_PORT, buildDir } from './env'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
}

export class Servers {
  mode: 'up' | 'stopped' | 'silent' = 'up'
  build: 'first' | 'second' = 'first'
  /** Served in place of a file of the build (the off switch). */
  override: Record<string, string> = {}
  /** Sent instead of the build's 404.html, when set. */
  page404: string | null = null
  /** Answered with a 500, once each (a fetch the worker makes half way through keeping the app). */
  failOnce = new Set<string>()
  /** Every path asked of the app's server. */
  served: string[] = []
  mock = new MockBackend()
  private app: Server | null = null
  private api: Server | null = null

  async start() {
    if (this.app) return
    this.app = await listen(APP_PORT, (req, res) => this.serveApp(req, res))
    this.api = await listen(API_PORT, (req, res) => void this.serveApi(req, res))
  }

  async stop() {
    const all = [this.app, this.api]
    this.app = this.api = null
    await Promise.all(all.map((s) => s && new Promise<void>((done) => { s.closeAllConnections(); s.close(() => done()) })))
  }

  async set(mode: 'up' | 'stopped' | 'silent') {
    this.mode = mode
    if (mode === 'stopped') return this.stop()
    // Keep-alive connections of the old mode must not answer for the new one.
    await this.stop()
    await this.start()
  }

  private serveApp(req: IncomingMessage, res: ServerResponse) {
    if (this.mode === 'silent') return
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x.invalid').pathname)
    this.served.push(path)
    if (this.failOnce.delete(path)) return void res.writeHead(500).end()
    const root = resolve(process.cwd(), buildDir(this.build))
    let file = join(root, path === '/' ? 'index.html' : path)
    let status = 200
    if (this.override[path] !== undefined) return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(this.override[path])
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      file = join(root, '404.html')
      status = 404
      if (this.page404 !== null) return void res.writeHead(404, { 'content-type': TYPES['.html'] }).end(this.page404)
    }
    res.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=0' })
    // The policy is written for an https backend (its realtime is wss:). The local one is http, and WebKit refuses its ws: unless named.
    res.end(extname(file) === '.html' ? readFileSync(file, 'utf8').replace("connect-src 'self'", `connect-src 'self' ws://localhost:${API_PORT}`) : readFileSync(file))
  }

  /** The mock is written for Playwright's route interception: hand it the same shapes. */
  private async serveApi(req: IncomingMessage, res: ServerResponse) {
    if (this.mode === 'silent') return
    const chunks: Buffer[] = []
    try {
      for await (const chunk of req) chunks.push(chunk as Buffer)
    } catch (error) {
      // A page closed, or left, while it was still sending: nobody waits for an answer, and it is not a fault of the app. Thrown on, it would
      // be nobody's to catch, and would fail whichever test is running.
      if (!req.complete) return
      throw error
    }
    const raw = Buffer.concat(chunks).toString()
    const request = {
      url: () => `${SUPABASE_URL}${req.url}`,
      method: () => req.method ?? 'GET',
      headers: () => Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
      postData: () => raw || null,
      postDataJSON: () => (raw ? JSON.parse(raw) : null),
      allHeaders: async () => Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
    } as unknown as Request
    const route = {
      request: () => request,
      fulfill: async (r: { status?: number; body?: string | Buffer; contentType?: string; headers?: Record<string, string>; json?: unknown }) => {
        res.writeHead(r.status ?? 200, { ...(r.contentType ? { 'content-type': r.contentType } : {}), ...r.headers })
        res.end(r.json !== undefined ? JSON.stringify(r.json) : (r.body ?? ''))
      },
      abort: async () => void res.destroy(),
      fallback: async () => void res.writeHead(404).end(),
    } as unknown as Route
    await this.mock.handle(route)
  }
}

function listen(port: number, handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer(handler)
    server.on('error', reject)
    // No host: both address families, whichever "localhost" means to the browser.
    server.listen(port, () => resolvePromise(server))
  })
}
