// auto-chase: the hourly reminder job. All of it lives in handler.ts (and the run*.ts / collect*.ts files it calls); see the header there.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { handleRequest, productionDeps } from './handler.ts'

Deno.serve((req) => handleRequest(req, productionDeps()))
