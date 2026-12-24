/**
 * The filled-button sweep (filledSweep in measure.ts) on small pages whose answer is known: every "must fail" page holds two main actions in the top
 * layer, however they are drawn or hidden; every "must pass" page holds one at most.
 */
import { test, expect } from '../support/test'
import { filledSweep, judged } from './measure'

const STYLE = `<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--action:#11706a;--action-pressed:#0e5a55;--action-soft:#e2f1ee;--danger:#b3261e}
body{margin:0;font:16px/20px sans-serif;background:#fff}
button,a{display:inline-block;height:44px;border:0;background:transparent;padding:0 16px}
.f{background:var(--action);color:#fff}
.red{background:var(--danger);color:#fff}
.t{background:var(--action-soft);border:1px solid var(--action);color:var(--action)}
[role=dialog]{position:fixed;inset:0;background:rgb(0 0 0 / 40%)}
.sheet{position:absolute;left:0;right:0;bottom:0;background:#fff;display:flex;flex-direction:column}
.body{height:300px;overflow:auto}
footer{border-top:1px solid #ccc;padding:8px}
</style>`

const sheet = (body: string, footer = '') => `<div role="dialog" aria-label="A sheet"><div class="sheet"><div class="body">${body}</div><footer>${footer}</footer></div></div>`

export const CASES: Array<{ name: string; fails: boolean; html: string }> = [
  { name: 'two filled buttons in one sheet', fails: true, html: sheet('<button class="f">Save</button><button class="f">Add</button>') },
  { name: 'one in the sheet and one in its pinned footer', fails: true, html: sheet('<button class="f">Itemise</button>', '<button class="f">Add</button>') },
  { name: 'one scrolled out of view', fails: true, html: sheet('<button class="f">Itemise</button><div style="height:900px"></div><button class="f">Save</button>') },
  { name: 'one scrolled out of view on a page', fails: true, html: '<button class="f">One</button><div style="height:2000px"></div><button class="f">Two</button>' },
  { name: 'one filled by a child', fails: true, html: sheet('<a href="#x" style="padding:0"><span class="f" style="display:block;height:44px;padding:0 16px">Open</span></a>', '<button class="f">Save</button>') },
  { name: 'a complete one and an incomplete one', fails: true, html: sheet('<button class="f">Itemise</button>', '<button class="f" data-incomplete="">Add</button>') },
  { name: 'red and teal together', fails: true, html: sheet('<button class="red">Delete</button>', '<button class="f">Save</button>') },
  { name: 'a pressed colour counts', fails: true, html: '<button style="background:var(--action-pressed)">Held</button><a href="#x" class="f">Go</a>' },
  { name: 'a bar over the sheet, not part of it', fails: true, html: `${sheet('', '<button class="f">Save</button>')}<div style="position:fixed;top:0;left:0"><button class="f">Undo</button></div>` },
  { name: 'filled on the page under a sheet', fails: false, html: `<button class="f">Add expense</button>${sheet('', '<button class="f">Save</button>')}` },
  { name: 'a chosen chip', fails: false, html: sheet('<button class="f" aria-pressed="true">Food</button><button class="f" role="tab" aria-selected="true">Days</button>', '<button class="f">Save</button>') },
  { name: 'incomplete alone', fails: false, html: sheet('', '<button class="f" data-incomplete="">Add</button>') },
  { name: 'a small filled disc inside a button', fails: false, html: '<button class="f">Save</button><button style="width:80px"><span class="f" style="display:inline-block;width:28px;height:28px"></span></button>' },
]

test.describe('the filled-button sweep', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  for (const c of CASES) {
    test(`${c.fails ? 'fails' : 'passes'}: ${c.name}`, async ({ page }) => {
      await page.setContent(`<!doctype html>${STYLE}${c.html}`)
      const top = judged(await page.evaluate(filledSweep))
      if (c.fails) expect(top.length, top.join(' | ')).toBeGreaterThan(1)
      else expect(top.length, top.join(' | ')).toBeLessThanOrEqual(1)
    })
  }
})
