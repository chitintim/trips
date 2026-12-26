/**
 * The offline pass has no retries, so a failure has to be readable from the one run that had it: for a test that fails, `capture.txt` in its
 * output folder says what each open page showed, and lists the page loads, console lines, page errors and requests that failed or were refused.
 * Text only; the data is the fixtures'. CI keeps the files (.github/workflows/ci.yml).
 */
import { writeFile } from 'node:fs/promises'
import { test as base, type Page } from '@playwright/test'

const KEPT_LINES = 400
const PAGE_CHARS = 4_000

const short = (url: string) => url.replace(/\?.*$/, '?…')

export const test = base.extend<{ capture: void }>({
  capture: [
    async ({ context }, use, testInfo) => {
      const started = Date.now()
      const log: string[] = []
      const note = (line: string) => void log.push(`${Date.now() - started}ms ${line}`)
      const pages: Page[] = []
      const watch = (page: Page) => {
        const n = pages.push(page)
        page.on('load', () => note(`page ${n} loaded ${short(page.url())}`))
        page.on('framenavigated', (frame) => frame === page.mainFrame() && note(`page ${n} at ${short(frame.url())}`))
        page.on('close', () => note(`page ${n} closed`))
        page.on('pageerror', (error) => note(`page ${n} error: ${error.message}`))
      }
      context.pages().forEach(watch)
      context.on('page', watch)
      context.on('console', (message) => note(`console.${message.type()}: ${message.text().slice(0, 500)}`))
      context.on('requestfailed', (request) => note(`failed ${request.method()} ${short(request.url())}: ${request.failure()?.errorText}`))
      context.on('response', (response) => void (response.status() >= 400 && note(`${response.status()} ${response.request().method()} ${short(response.url())}`)))

      await use()

      if (testInfo.status === testInfo.expectedStatus) return
      const shown: string[] = []
      for (const [i, page] of pages.entries()) {
        if (page.isClosed()) continue
        let timer: ReturnType<typeof setTimeout> | undefined
        const text = await Promise.race([
          page.evaluate(() => document.body?.innerText ?? '').catch((error: Error) => `(could not be read: ${error.message})`),
          new Promise<string>((done) => { timer = setTimeout(() => done('(could not be read in 3 s)'), 3_000) }),
        ])
        clearTimeout(timer)
        shown.push(`== page ${i + 1} at ${short(page.url())}\n${text.slice(0, PAGE_CHARS)}`)
      }
      await writeFile(testInfo.outputPath('capture.txt'), [...shown, `== what happened (last ${KEPT_LINES})`, ...log.slice(-KEPT_LINES), ''].join('\n'))
    },
    { auto: true },
  ],
})
