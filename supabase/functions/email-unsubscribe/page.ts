// The small HTML pages of email-unsubscribe. Plain, mobile friendly, light and dark. Everything shown from outside is escaped.
import { escapeHtml } from '../_shared/emailTemplate.ts'
import { BRAND_NAME } from '../_shared/emailTemplate.ts'

function shell(title: string, inner: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f5f5f4;color:#1c1917}
main{max-width:480px;margin:0 auto;background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:24px 20px}
h1{font-size:20px;margin:0 0 12px}
p{font-size:15px;line-height:1.55;margin:0 0 12px}
.brand{font-size:13px;color:#0f766e;font-weight:700;margin:0 0 12px}
button{font:inherit;font-size:15px;font-weight:600;border-radius:8px;padding:12px 20px;cursor:pointer;border:1px solid #0f766e;background:#0f766e;color:#fff;min-height:44px}
button.secondary{background:#fff;color:#0f766e}
@media (prefers-color-scheme: dark){body{background:#1c1917;color:#f5f5f4}main{background:#292524;border-color:#44403c}button.secondary{background:#292524;color:#5eead4;border-color:#5eead4}}
</style>
</head>
<body>
<main>
<p class="brand">${escapeHtml(BRAND_NAME)}</p>
${inner}
</main>
</body>
</html>`
}

export type Scope = { scope: 'all' } | { scope: 'trip'; tripName: string | null }

function what(s: Scope): string {
  return s.scope === 'all' ? 'all reminder emails' : s.tripName ? `reminder emails from ${s.tripName}` : 'reminder emails from this trip'
}

/** Asks first. Nothing has changed yet when this page is shown. */
export function confirmPage(s: Scope, postUrl: string): string {
  return shell('Stop reminder emails', `<h1>Stop these emails?</h1>
<p>You will no longer get ${escapeHtml(what(s))}. You can turn them back on straight after, or any time in your profile in the app.</p>
<form method="post" action="${escapeHtml(postUrl)}"><input type="hidden" name="action" value="stop"><button type="submit">Stop ${escapeHtml(what(s))}</button></form>`)
}

export function donePage(s: Scope, postUrl: string): string {
  return shell('Emails stopped', `<h1>Done</h1>
<p>You will no longer get ${escapeHtml(what(s))}.</p>
<p>Changed your mind?</p>
<form method="post" action="${escapeHtml(postUrl)}"><input type="hidden" name="action" value="resume"><button type="submit" class="secondary">Turn them back on</button></form>`)
}

export function resumedPage(s: Scope): string {
  return shell('Emails back on', `<h1>Back on</h1><p>You will get ${escapeHtml(what(s))} again.</p>`)
}

export function messagePage(title: string, text: string): string {
  return shell(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>`)
}
