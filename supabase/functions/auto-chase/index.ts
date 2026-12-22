// auto-chase: the hourly reminder job. All of it lives in handler.ts (and the run*.ts / collect*.ts files it calls); see the header there.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { withHeartbeat } from '../_shared/heartbeat.ts'
import { handleRequest, productionDeps } from './handler.ts'

// The heartbeat (one job_runs row per real run) wraps the whole request: it records nothing for refused calls, preflights and dry or test calls.
Deno.serve(withHeartbeat('auto-chase', (req) => handleRequest(req, productionDeps())))
