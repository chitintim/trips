// Entry point: see handler.ts for what this function does and why it is public (verify_jwt = false in config.toml).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { serviceClient } from '../_shared/supabaseClients.ts'
import { allowedOrigins } from '../_shared/paymentNoticeCore.ts'
import { handle } from './handler.ts'

const APP_BASE_URL = (Deno.env.get('APP_BASE_URL') ?? 'https://trips.fontem.ai').replace(/\/$/, '')
const ORIGINS = allowedOrigins(APP_BASE_URL, Deno.env.get('INVITE_SIGNUP_ALLOWED_ORIGINS'))

const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
const background = runtime?.waitUntil ? (p: Promise<unknown>) => runtime.waitUntil!(p) : undefined

Deno.serve((req) => handle(req, { admin: serviceClient(), origins: ORIGINS, now: () => new Date(), background }))
