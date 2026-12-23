/**
 * THE TWO EMAIL SWITCHES, in one place (20261224100000).
 *   users.email_notifications_enabled   reminders: the daily email and receipt reminders.
 *   users.personal_emails_enabled       about the person's money and their place: "X says they paid you" and its answers, a receipt sent to the
 *                                       table and its result, a place offered from the waitlist.
 * A deleted account (users.deleted_at) has both off. A database without the new column has ONE switch that means both (the old rule).
 * Pure apart from `readWithChoices`, which only chooses the column list.
 */
import { unsubscribePageUrl, unsubscribeUrlFor } from './unsubscribeToken.ts'
import type { EmailFooterLinks } from './emailTemplate.ts'

export interface EmailChoiceRow {
  email_notifications_enabled?: boolean | null
  /** undefined = the column does not exist yet. */
  personal_emails_enabled?: boolean | null
  deleted_at?: string | null
}

export const wantsReminders = (u: EmailChoiceRow | null | undefined): boolean => !u?.deleted_at && u?.email_notifications_enabled !== false

export const wantsPersonal = (u: EmailChoiceRow | null | undefined): boolean =>
  !u?.deleted_at && (u?.personal_emails_enabled ?? u?.email_notifications_enabled) !== false

export const hasTwoSwitches = (u: EmailChoiceRow | null | undefined): boolean => typeof u?.personal_emails_enabled === 'boolean'

/** The column lists to try, newest first. */
export const choiceColumns = (base: string): string[] => [`${base}, personal_emails_enabled, deleted_at`, `${base}, deleted_at`, base]

export const isMissingColumnError = (error: { code?: string; message?: string } | null | undefined): boolean =>
  !!error && /42703|PGRST204|column .*does not exist|could not find .* column/i.test(`${error.code ?? ''} ${error.message ?? ''}`)

/** Run a users read with the newest column list the database knows. Any other error is returned as it is: it never widens who is emailed. */
export async function readWithChoices<T>(
  base: string,
  read: (columns: string) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>,
): Promise<{ data: T | null; error: { code?: string; message?: string } | null }> {
  let result!: { data: unknown; error: { code?: string; message?: string } | null }
  for (const columns of choiceColumns(base)) {
    result = await read(columns)
    if (!isMissingColumnError(result.error)) break
  }
  return result as { data: T | null; error: { code?: string; message?: string } | null }
}

export interface LinkSettings {
  /** undefined = read from the function's environment. */
  secret?: string | null
  functionsBaseUrl?: string | null
}

export const PERSONAL_UNSUBSCRIBE_LABEL = 'Stop emails about my money and my place'

export const emailsProfileUrl = (appBaseUrl: string): string => `${appBaseUrl.replace(/\/+$/, '')}/?profile=emails`

/**
 * The header address and footer links of an email about a person's money or place. Before the second switch exists the link is the old
 * stop-everything one, which the old page and function understand.
 */
export async function personalEmailLinks(
  user: (EmailChoiceRow & { id: string }) | null | undefined,
  appBaseUrl: string,
  settings: LinkSettings = {},
): Promise<{ unsubscribeUrl: string | undefined; footer: EmailFooterLinks }> {
  const two = hasTwoSwitches(user)
  const url = user ? await unsubscribeUrlFor({ userId: user.id, scope: two ? 'personal' : 'everything', secret: settings.secret, functionsBaseUrl: settings.functionsBaseUrl }) : null
  return {
    unsubscribeUrl: url ?? undefined,
    footer: {
      unsubscribeUrl: unsubscribePageUrl(url, appBaseUrl),
      ...(two ? { unsubscribeLabel: PERSONAL_UNSUBSCRIBE_LABEL } : {}),
      profileUrl: emailsProfileUrl(appBaseUrl),
    },
  }
}
