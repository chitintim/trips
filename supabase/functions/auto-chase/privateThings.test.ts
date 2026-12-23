/**
 * Review 115: a door code, a Wi-Fi password or a group message never leaves by a road it should not. Kept structurally, not by reading free text:
 * no function that writes an email or a calendar feed reads the codes table at all, and the calendar feed (opened without sign-in) reads no group message.
 * A note or a message that somebody types a code INTO is sent as written: warning about that is the app's job (review 115 section 7 row 5).
 */
import { assertEquals } from 'jsr:@std/assert@1'

const root = new URL('../', import.meta.url)
async function sources(dir: URL, out: Array<[string, string]> = []) {
  for await (const e of Deno.readDir(dir)) {
    const url = new URL(e.name + (e.isDirectory ? '/' : ''), dir)
    if (e.isDirectory) await sources(url, out)
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$|^testing\.ts$/.test(e.name)) out.push([url.pathname.slice(root.pathname.length), await Deno.readTextFile(url)])
  }
  return out
}

Deno.test('only the assistant\'s name list reads the codes table, and it never selects a value; only the daily email reads group messages', async () => {
  const all = await sources(root)
  const readers = (table: string) => all.filter(([, s]) => new RegExp(`from\\(\\s*['"\`]${table}['"\`]|get_${table}`).test(s)).map(([f]) => f).sort()
  assertEquals(readers('trip_essentials'), ['trip-chat/tools/read/notes.ts'])
  assertEquals(readers('trip_updates'), ['auto-chase/collectUpdates.ts'])
  const notes = all.find(([f]) => f === 'trip-chat/tools/read/notes.ts')![1]
  assertEquals(/from\('trip_essentials'\)\.select\('kind, label, sort'\)/.test(notes), true)
})
