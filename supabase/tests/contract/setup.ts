process.env.VITE_SUPABASE_URL ??= 'https://test.invalid.supabase.co'
process.env.VITE_SUPABASE_ANON_KEY ??= 'test-anon-key-not-real'
// deep enough to reach the app's own call site through React Query and the wrappers
Error.stackTraceLimit = 80
