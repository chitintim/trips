import { fileURLToPath } from 'node:url'
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

const dirname = fileURLToPath(new URL('.', import.meta.url))

export default tseslint.config(
  { ignores: ['dist'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // Style-grade rules kept visible but non-blocking (legacy any-casts on
      // avatar_data/metadata Json columns; empty compound-component props).
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      // A leading underscore marks "deliberately unused" (a callback argument, or a field dropped by destructuring).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Type-aware linting, scoped to the app source tree covered by
    // tsconfig.json (include: ["src"]). Deliberately a separate block from
    // the ts/tsx block above (rather than adding parserOptions.project
    // there) so files outside src/ that match **/*.{ts,tsx} — vite.config.ts,
    // playwright config, supabase/functions/** (Deno edge functions, not
    // part of this tsconfig project) — don't hit "file was not found in the
    // project" errors when someone runs `npm run lint` (whole repo) locally.
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: dirname,
      },
    },
    rules: {
      // Defense-in-depth against detached-method bugs: calling a method
      // torn off its object (e.g. `const rpc = supabase.rpc as unknown as
      // (...)`) loses its `this` binding and throws at call time. Bit
      // production twice from this exact supabase.rpc pattern (2026-07-10
      // incident). Verified against a repro of that pattern: this rule
      // flags it, and it adds zero new findings on the current codebase.
      '@typescript-eslint/unbound-method': 'error',
    },
  },
  {
    // Date lint (OPS-2 / W1-H time model). Both rules are warnings for now: each existing site is fixed by the package that owns the file.
    //  1. `x.toISOString().slice(...)` gives the UTC date, which is the wrong day for anyone east or west of London in the evening/morning.
    //  2. `new Date(row.some_date)` parses a YYYY-MM-DD string as UTC midnight, then local formatting can show the day before.
    // Use the helpers in src/lib/time (W1-H) instead. Tests are exempt: they build fixtures from fixed instants on purpose.
    files: ['src/**/*.{ts,tsx}', 'supabase/functions/**/*.ts'],
    ignores: ['**/*.test.{ts,tsx}', 'src/test/**', 'supabase/functions/**/testing.ts'],
    rules: {
      'no-restricted-syntax': [
        'warn',
        {
          selector: "CallExpression[callee.property.name='slice'] > MemberExpression[object.callee.property.name='toISOString']",
          message: "toISOString().slice(...) is the UTC date, not the person's date. Use the date helpers in src/lib/time (todayLocal, tripToday, toYmd).",
        },
        {
          selector:
            "NewExpression[callee.name='Date'][arguments.0.type='MemberExpression'][arguments.0.property.name=/_date$|^date$|start_date|end_date|due_date|payment_date/]",
          message: "new Date('YYYY-MM-DD') reads the day as UTC midnight and can show the wrong day. Use parseYmd / the date helpers in src/lib/time.",
        },
      ],
    },
  },
  {
    // The deploy base path is configurable (VITE_BASE). Hard-coded '/trips/' in app code breaks the day the site moves to the root.
    // Warning until W1-F has removed the current uses; W2 flips it to 'error'.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'src/test/**'],
    rules: {
      'no-restricted-syntax': [
        'warn',
        // Re-stated here because a later block replaces an earlier block's rule options; keep these two in step with the block above.
        {
          selector: "CallExpression[callee.property.name='slice'] > MemberExpression[object.callee.property.name='toISOString']",
          message: "toISOString().slice(...) is the UTC date, not the person's date. Use the date helpers in src/lib/time (todayLocal, tripToday, toYmd).",
        },
        {
          selector:
            "NewExpression[callee.name='Date'][arguments.0.type='MemberExpression'][arguments.0.property.name=/_date$|^date$|start_date|end_date|due_date|payment_date/]",
          message: "new Date('YYYY-MM-DD') reads the day as UTC midnight and can show the wrong day. Use parseYmd / the date helpers in src/lib/time.",
        },
        {
          selector: "Literal[value='/trips/']",
          message: "Do not hard-code the '/trips/' base path; the app can move to the site root. Use import.meta.env.BASE_URL or a router link.",
        },
      ],
    },
  },
)
