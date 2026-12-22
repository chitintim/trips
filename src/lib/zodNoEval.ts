/**
 * zod tries `new Function` once to see whether it may compile its validators. The page's Content-Security-Policy refuses that (no 'unsafe-eval'),
 * which works out the same but leaves a violation in the console on every visit, hiding real ones. Tell zod not to try. zod reads this global, so
 * no import of zod is needed here; imported first by main.tsx.
 */
const g = globalThis as { __zod_globalConfig?: { jitless?: boolean } }
g.__zod_globalConfig ??= {}
g.__zod_globalConfig.jitless = true
