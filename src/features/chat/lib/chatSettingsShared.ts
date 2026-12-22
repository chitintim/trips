/**
 * Assistant switches: the words and value lists the browser and the trip-chat function must agree on.
 * Mirrored byte for byte at src/features/chat/lib/chatSettingsShared.ts (scripts/check-contract-drift.mjs).
 * Only plain constants and types live here, so both sides can import it.
 */
export const SITE_MODES = ['off', 'answers', 'actions'] as const
export const ACTIONS_SCOPES = ['upcoming', 'all'] as const
export const TRIP_CHAT_VALUES = ['inherit', 'off'] as const
export const TRIP_ACTIONS_VALUES = ['inherit', 'off', 'on'] as const

export type SiteMode = (typeof SITE_MODES)[number]
export type ActionsScope = (typeof ACTIONS_SCOPES)[number]
export type TripChatSetting = (typeof TRIP_CHAT_VALUES)[number]
export type TripActionsSetting = (typeof TRIP_ACTIONS_VALUES)[number]

/** HTTP 403 { error, code } when the assistant is switched off for a trip. */
export const CHAT_OFF_CODE = 'chat_off'
export const CHAT_OFF_MESSAGE = 'The assistant is switched off for this trip.'
