/** Pure builders for the `trips.chase_settings` writes: merged over the raw jsonb, which also carries keys owned by other flows. */
import type { Json } from '../../../types/database.types'
import type { ChaseSettings } from './chaseSettings'

function raw(existing: unknown): Record<string, Json> {
  return existing && typeof existing === 'object' && !Array.isArray(existing) ? (existing as Record<string, Json>) : {}
}

/** The reminder settings sheet's save. */
export function buildChaseSettingsUpdate(existing: unknown, settings: ChaseSettings, aiAutonomy: unknown): { chase_settings: Json } {
  return { chase_settings: { ...raw(existing), ...(settings as unknown as Record<string, Json>), ai_autonomy: aiAutonomy as Json } as Json }
}

/** "Turn reminders on". Turning reminders on must not also start deciding questions for people (auto-decide only ever ran on trips with reminders on): keep it off unless it was set. */
export function buildRemindersOnUpdate(existing: unknown): { chase_settings: Json } {
  const current = raw(existing)
  return { chase_settings: { ...current, enabled: true, paused: false, auto_decide: current.auto_decide ?? false } as Json }
}
