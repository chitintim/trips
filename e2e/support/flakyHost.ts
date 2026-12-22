/**
 * A real web server in front of `vite preview` that fails the first request for one file. Used where request interception
 * would change what is being tested (how a browser caches a file that failed to load).
 */
import http from 'node:http'
import { APP_BIND, APP_PORT } from './env'

export async function flakyHost(filePattern: RegExp): Promise<{ origin: string; requests: () => number; close: () => void }> {
  let requests = 0
  const server = http.createServer((req, res) => {
    if (filePattern.test(req.url!) && requests++ === 0) {
      res.writeHead(503)
      return void res.end('unavailable')
    }
    http.get({ host: APP_BIND, port: APP_PORT, path: req.url, headers: req.headers }, (from) => {
      res.writeHead(from.statusCode!, from.headers)
      from.pipe(res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  return {
    origin: `http://localhost:${(server.address() as { port: number }).port}`,
    requests: () => requests,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
