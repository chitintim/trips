/**
 * Shared branded email template for every outgoing "Tim's Trip Planner"
 * email (currently: the auto-chase digest, which bundles action-deadline
 * reminders and the other chase kinds into one email per user per day).
 *
 * Design constraints (email-client reality, not web reality):
 *  - single column, max-width 560px, table-free flexible divs except the
 *    actions table itself (a real <table> -- it IS tabular data);
 *  - all styles inline (many clients strip <style> blocks);
 *  - no images, no webfonts -- system font stack only;
 *  - one clear call-to-action button linking to the app.
 *
 * Keep this the ONLY place email chrome lives: any new outgoing email
 * should compose renderBrandedEmail() (or renderDigestEmail() for
 * digest-shaped content) rather than hand-rolling its own HTML.
 */

// The SENDER and brand name of every email. The installed app is called "Trips"; email keeps the longer name (the owner's decision, docs/GLOSSARY.md,
// "App"). scripts/check-copy.mjs fails CI if this changes.
export const BRAND_NAME = "Tim's Trip Planner"

const COLORS = {
  ink: '#1c1917', // near-black text
  muted: '#78716c', // stone-500 secondary text
  border: '#e7e5e4', // stone-200 hairlines
  bg: '#f5f5f4', // stone-100 page background
  card: '#ffffff',
  brand: '#0f766e', // teal-700: header accent + button
  dueSoonBg: '#fef3c7',
  dueSoonText: '#b45309',
  upcomingBg: '#e7e5e4',
  upcomingText: '#57534e',
}

export type StatusChipTone = 'due-soon' | 'upcoming'

export interface DigestActionRow {
  title: string
  /** e.g. "Fri 1 Aug" or "Trip start (Sat 29 Aug)" */
  deadlineLabel: string
  /** e.g. "Was due 5 Jan", "Due tomorrow", "Due in 6 days" */
  chipLabel: string
  chipTone: StatusChipTone
  /** Exact deep link to this to-do (`?open=todo:<id>`). Optional: older callers just show the title. */
  link?: string
}

export interface DigestTripSection {
  tripName: string
  tripLink: string
  /** Messages an organiser asked to have told ("From Olivia: ..."), newest first. Shown first in the section. News, not to-dos. */
  updates?: Array<{ text: string; link: string }>
  /** Deadline'd trip actions, rendered as a table. */
  actionRows: DigestActionRow[]
  /** Any other open loops (votes, RSVPs, settlements, ...), rendered as a list. */
  otherLines: Array<{ description: string; link: string }>
  /**
   * "We have an answer" lines (Phase 4D): decided questions, announced once.
   * They are news, not to-dos: rendered in their own block and never counted
   * in the "to-dos waiting on you" subject.
   */
  decisions?: DigestDecision[]
  /** `${tripLink}?open=todos` -- rendered as the "See all your to-dos" footer link when set. */
  todosLink?: string
  /** One-click "stop emails from this trip" page. Rendered as a small link under the trip's list when set. */
  muteUrl?: string | null
}

export interface DigestDecision {
  /** `"Where to stay" -- it's Hotel Kumo` */
  headline: string
  /** Price line, who is booking it, ... (plain text). */
  details: string[]
  /** `?open=question:<id>` deep link. */
  link: string
}

/** Heading of the decisions block (the approved "We have an answer" wording). */
export const DECISIONS_HEADING = 'We have an answer'

/** Link text for the per-trip "all my to-dos" footer (same words as the app's EMAIL_TODOS_FOOTER). */
export const TODOS_FOOTER_LABEL = 'See all your to-dos'

/** Links in the footer of a reminder email. Both optional: without an unsubscribe link the footer points at the profile setting only. */
export interface EmailFooterLinks {
  /** One-click "stop all reminder emails" page (email-unsubscribe). null/absent when the server has no UNSUBSCRIBE_SECRET. */
  unsubscribeUrl?: string | null
  /** The stop link's words when it stops something other than the reminders. */
  unsubscribeLabel?: string
  /** Where the person can change the setting themselves (their profile in the app). */
  profileUrl?: string | null
}

export interface DigestEmailInput {
  /** The most important thing and its day (emailTemplateSubject.ts). */
  subject: string
  /** The one main button, to that first thing. */
  cta: { label: string; url: string }
  greetingName: string
  sections: DigestTripSection[]
  footer?: EmailFooterLinks
  /** Shown once under the greeting, e.g. "Times are shown in UK time." */
  zoneNote?: string
}

export interface RenderedEmail {
  subject: string
  html: string
  text: string
  /**
   * Total actionable items (action rows + other lines) across the rendered
   * sections. Callers MUST NOT send the email when this is 0 -- an empty
   * "0 things need your attention" digest is noise, not a nudge.
   */
  itemCount: number
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function chipStyles(tone: StatusChipTone): { bg: string; fg: string } {
  if (tone === 'due-soon') return { bg: COLORS.dueSoonBg, fg: COLORS.dueSoonText }
  return { bg: COLORS.upcomingBg, fg: COLORS.upcomingText }
}

function renderChip(label: string, tone: StatusChipTone): string {
  const { bg, fg } = chipStyles(tone)
  return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:600;white-space:nowrap;">${escapeHtml(label)}</span>`
}

/** The date column is left empty where the chip already says the day ("Was due 5 Jan"). */
const dayBeside = (r: DigestActionRow): string => (r.chipLabel.startsWith('Was due') ? '' : r.deadlineLabel)

function renderActionsTable(rows: DigestActionRow[]): string {
  const trs = rows
    .map(
      (r) => `
      <tr>
        <td style="padding:10px 12px 10px 0;border-bottom:1px solid ${COLORS.border};font-size:14px;color:${COLORS.ink};">${r.link ? `<a href="${escapeHtml(r.link)}" style="color:${COLORS.ink};text-decoration:underline;">${escapeHtml(r.title)}</a>` : escapeHtml(r.title)}</td>
        <td style="padding:10px 12px 10px 0;border-bottom:1px solid ${COLORS.border};font-size:13px;color:${COLORS.muted};white-space:nowrap;">${escapeHtml(dayBeside(r))}</td>
        <td style="padding:10px 0;border-bottom:1px solid ${COLORS.border};text-align:right;">${renderChip(r.chipLabel, r.chipTone)}</td>
      </tr>`
    )
    .join('')
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:4px 0 8px;">
      <tr>
        <th align="left" style="padding:0 12px 6px 0;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.muted};border-bottom:2px solid ${COLORS.border};">To-do</th>
        <th align="left" style="padding:0 12px 6px 0;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.muted};border-bottom:2px solid ${COLORS.border};">Deadline</th>
        <th align="right" style="padding:0 0 6px;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.muted};border-bottom:2px solid ${COLORS.border};">Status</th>
      </tr>
      ${trs}
    </table>`
}

/**
 * Generic branded shell: header bar, white card with the given body HTML,
 * button, footer. `bodyHtml` is trusted template output -- escape any user
 * data BEFORE interpolating it into the fragments you pass in.
 */
export function renderBrandedEmail(opts: {
  bodyHtml: string
  ctaLabel: string
  ctaUrl: string
  footerLine: string
  /** Trusted HTML rendered directly under the button (a secondary link, a one-line note). Escape user data first. */
  afterCtaHtml?: string
  /** Footer links (stop-all and profile). Without them the footer keeps its plain "profile settings" line. */
  footer?: EmailFooterLinks
}): string {
  const links = opts.footer ?? {}
  const linkStyle = `color:${COLORS.muted};text-decoration:underline;`
  const footerActions = [
    links.unsubscribeUrl ? `<a href="${escapeHtml(links.unsubscribeUrl)}" style="${linkStyle}">${escapeHtml(links.unsubscribeLabel ?? UNSUBSCRIBE_LABEL)}</a>` : '',
    links.profileUrl ? `<a href="${escapeHtml(links.profileUrl)}" style="${linkStyle}">${PROFILE_LABEL}</a>` : '',
  ].filter(Boolean)
  const footerTail = footerActions.length > 0 ? footerActions.join(' &middot; ') : 'You can turn these emails off in your profile settings.'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(BRAND_NAME)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.bg};">
  <div style="margin:0;padding:24px 12px;background:${COLORS.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;">
      <div style="padding:14px 20px;background:${COLORS.brand};border-radius:12px 12px 0 0;">
        <span style="color:#ffffff;font-size:16px;font-weight:700;letter-spacing:0.01em;">${escapeHtml(BRAND_NAME)}</span>
      </div>
      <div style="background:${COLORS.card};border:1px solid ${COLORS.border};border-top:none;border-radius:0 0 12px 12px;padding:24px 20px;">
        ${opts.bodyHtml}
        <div style="text-align:center;margin:24px 0 8px;">
          <a href="${escapeHtml(opts.ctaUrl)}" style="display:inline-block;background:${COLORS.brand};color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 28px;border-radius:8px;">${escapeHtml(opts.ctaLabel)}</a>
        </div>${opts.afterCtaHtml ? `\n        ${opts.afterCtaHtml}` : ''}
      </div>
      <div style="padding:16px 20px;text-align:center;">
        <p style="margin:0;font-size:12px;line-height:1.5;color:${COLORS.muted};">${escapeHtml(opts.footerLine)}<br>${footerTail}</p>
      </div>
    </div>
  </div>
</body>
</html>`
}

export const UNSUBSCRIBE_LABEL = 'Stop all reminder emails'
export const PROFILE_LABEL = 'Change this in your profile'
export const MUTE_TRIP_LABEL = 'Stop emails from this trip'

/** The plain-text footer lines matching renderBrandedEmail's footer. */
export function footerText(footerLine: string, links: EmailFooterLinks | undefined): string {
  const lines = [footerLine]
  if (links?.unsubscribeUrl) lines.push(`${links.unsubscribeLabel ?? UNSUBSCRIBE_LABEL}: ${links.unsubscribeUrl}`)
  if (links?.profileUrl) lines.push(`${PROFILE_LABEL}: ${links.profileUrl}`)
  if (!links?.unsubscribeUrl && !links?.profileUrl) lines.push('You can turn these emails off in your profile settings.')
  return lines.join('\n')
}

/** One line, no control characters: for subjects and names that end up in headers. */
function oneLine(s: string): string {
  // deno-lint-ignore no-control-regex
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/**
 * A clearly secondary button (outlined, not filled) for use in `afterCtaHtml`, under the primary
 * renderBrandedEmail button. Label and URL are escaped here.
 */
export function renderSecondaryButton(label: string, url: string): string {
  return `<div style="text-align:center;margin:8px 0 8px;"><a href="${escapeHtml(url)}" style="display:inline-block;background:${COLORS.card};color:${COLORS.brand};text-decoration:none;font-size:14px;font-weight:600;padding:10px 24px;border-radius:8px;border:1px solid ${COLORS.brand};">${escapeHtml(label)}</a></div>`
}

const sectionCount = (s: DigestTripSection): number => s.actionRows.length + s.otherLines.length + (s.decisions?.length ?? 0) + (s.updates?.length ?? 0)

/**
 * The one digest email per user per day: per-trip sections with an actions
 * table (deadline'd trip actions) and a plain list for other open loops.
 */
export function renderDigestEmail(rawInput: DigestEmailInput): RenderedEmail {
  // Guard (a): a trip section with zero items must not render -- an empty
  // heading with a headers-only table tells the reader nothing. Guard (b)
  // lives in `itemCount` on the return value: when every section is empty
  // the whole email must not be SENT either (enforced by both the sweep
  // and test_digest paths in auto-chase).
  const input: DigestEmailInput = {
    ...rawInput,
    sections: rawInput.sections.filter((s) => sectionCount(s) > 0),
  }
  const itemCount = input.sections.reduce((n, s) => n + sectionCount(s), 0)
  const todoCount = input.sections.reduce((n, s) => n + s.actionRows.length + s.otherLines.length, 0)

  const intro = todoCount > 0
    ? 'A few to-dos are waiting on you:'
    : input.sections.some((s) => (s.updates?.length ?? 0) > 0) ? 'News from your trips:' : 'Good news from your trips:'

  const sectionsHtml = input.sections
    .map((s) => {
      const others =
        s.otherLines.length > 0
          ? `<ul style="margin:4px 0 8px;padding-left:20px;">${s.otherLines
              .map(
                (l) =>
                  `<li style="margin:6px 0;font-size:14px;line-height:1.5;color:${COLORS.ink};">${escapeHtml(l.description)} <a href="${escapeHtml(l.link)}" style="color:${COLORS.brand};">Open</a></li>`
              )
              .join('')}</ul>`
          : ''
      const decisions =
        (s.decisions?.length ?? 0) > 0
          ? `<p style="margin:12px 0 4px;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.muted};font-weight:600;">${DECISIONS_HEADING}</p>
             <ul style="margin:4px 0 8px;padding-left:20px;">${s
               .decisions!.map(
                 (d) =>
                   `<li style="margin:6px 0;font-size:14px;line-height:1.5;color:${COLORS.ink};">${escapeHtml(d.headline)}${d.details
                     .map((x) => `<br><span style="color:${COLORS.muted};font-size:13px;">${escapeHtml(x)}</span>`)
                     .join('')} <a href="${escapeHtml(d.link)}" style="color:${COLORS.brand};">Open</a></li>`
               )
               .join('')}</ul>`
          : ''
      // The to-dos footer only makes sense when this trip has to-dos in the email.
      const todosFooter = s.todosLink && s.actionRows.length + s.otherLines.length > 0
        ? `<p style="margin:4px 0 8px;font-size:13px;"><a href="${escapeHtml(s.todosLink)}" style="color:${COLORS.brand};">${TODOS_FOOTER_LABEL}</a></p>`
        : ''
      const mute = s.muteUrl
        ? `<p style="margin:0 0 8px;font-size:12px;"><a href="${escapeHtml(s.muteUrl)}" style="color:${COLORS.muted};text-decoration:underline;">${MUTE_TRIP_LABEL}</a></p>`
        : ''
      const updates = (s.updates ?? [])
        .map((u) => `<p style="margin:4px 0 8px;font-size:14px;line-height:1.5;color:${COLORS.ink};">${escapeHtml(u.text)} <a href="${escapeHtml(u.link)}" style="color:${COLORS.brand};">Open</a></p>`)
        .join('')
      return `
      <h2 style="margin:20px 0 8px;font-size:17px;color:${COLORS.ink};">${escapeHtml(s.tripName)}</h2>
      ${updates}
      ${s.actionRows.length > 0 ? renderActionsTable(s.actionRows) : ''}
      ${others}
      ${decisions}
      ${todosFooter}
      ${mute}`
    })
    .join('')

  const bodyHtml = `
    <p style="margin:0 0 4px;font-size:15px;color:${COLORS.ink};">Hi ${escapeHtml(input.greetingName)},</p>
    <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:${COLORS.muted};">${intro}</p>
    ${input.zoneNote ? `<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:${COLORS.muted};">${escapeHtml(input.zoneNote)}</p>` : ''}
    ${sectionsHtml}`

  // "reminders are on for it" is only said of trips that have a reminder in this email
  const reminding = input.sections.filter((s) => sectionCount(s) > (s.updates?.length ?? 0))
  const tripNames = (reminding.length > 0 ? reminding : input.sections).map((s) => oneLine(s.tripName))
  const why = reminding.length > 0 ? ' and reminders are on for ' : ''
  const footerLine =
    tripNames.length === 1
      ? `You're receiving this because you're on the trip ${tripNames[0]}${why ? `${why}it` : ''}.`
      : `You're receiving this because you're on these trips${why ? `${why}them` : ''}: ${tripNames.join(', ')}.`

  const html = renderBrandedEmail({
    bodyHtml,
    ctaLabel: input.cta.label,
    ctaUrl: input.cta.url,
    footerLine,
    footer: input.footer,
  })

  // Plain-text mirror for clients that prefer it.
  const textSections = input.sections
    .map((s) => {
      const actionLines = s.actionRows.map(
        (r) => `  • ${r.title} — ${dayBeside(r) ? `${r.deadlineLabel} (${r.chipLabel})` : r.chipLabel}${r.link ? `\n    ${r.link}` : ''}`
      )
      const otherLines = s.otherLines.map((l) => `  • ${l.description}\n    ${l.link}`)
      const decisionLines = (s.decisions ?? []).flatMap((d, i) => [
        ...(i === 0 ? [`  ${DECISIONS_HEADING}:`] : []),
        `  • ${d.headline}${d.details.map((x) => `\n    ${x}`).join('')}\n    ${d.link}`,
      ])
      const footer = s.todosLink && s.actionRows.length + s.otherLines.length > 0 ? [`  ${TODOS_FOOTER_LABEL}: ${s.todosLink}`] : []
      const mute = s.muteUrl ? [`  ${MUTE_TRIP_LABEL}: ${s.muteUrl}`] : []
      const updateLines = (s.updates ?? []).map((u) => `  • ${u.text}\n    ${u.link}`)
      return `${s.tripName}\n${[...updateLines, ...actionLines, ...otherLines, ...decisionLines, ...footer, ...mute].join('\n')}`
    })
    .join('\n\n')
  const text = `Hi ${input.greetingName},\n\n${intro}\n${input.zoneNote ? `${input.zoneNote}\n` : ''}\n${textSections}\n\n${input.cta.label}: ${input.cta.url}\n\n${footerText(footerLine, input.footer)}`

  return { subject: oneLine(input.subject), html, text, itemCount }
}

export interface WaitlistOfferEmailInput {
  greetingName: string
  tripName: string
  /** When the offer ends, already in the person's own words and zone, e.g. "Fri 12 Dec, 17:00 (HK time)". */
  expiresLabel: string
  openUrl: string
  footer?: EmailFooterLinks
}

/** "A place has opened up": the one transactional email a waitlist offer sends. */
export function renderWaitlistOfferEmail(input: WaitlistOfferEmailInput): { subject: string; html: string; text: string } {
  const trip = oneLine(input.tripName)
  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:15px;color:${COLORS.ink};">Hi ${escapeHtml(input.greetingName)},</p>
    <p style="margin:0 0 8px;font-size:16px;line-height:1.5;color:${COLORS.ink};font-weight:600;">A place has opened up on ${escapeHtml(trip)}.</p>
    <p style="margin:0;font-size:14px;line-height:1.6;color:${COLORS.muted};">It is yours until ${escapeHtml(input.expiresLabel)}. After that it passes to the next person on the waitlist.</p>`
  const footerLine = `You're receiving this because you're on the waitlist for ${trip}.`
  const html = renderBrandedEmail({ bodyHtml, ctaLabel: 'Open the trip', ctaUrl: input.openUrl, footerLine, footer: input.footer })
  const text = `Hi ${input.greetingName},\n\nA place has opened up on ${trip}.\n\nIt is yours until ${input.expiresLabel}. After that it passes to the next person on the waitlist.\n\nOpen the trip: ${input.openUrl}\n\n${footerText(footerLine, input.footer)}`
  return { subject: oneLine(`A place has opened up on ${trip}`), html, text }
}
