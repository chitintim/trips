import { fileURLToPath } from 'node:url'
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { DATE_LINT_RULES } from './src/lib/time/lintRules.mjs'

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
    // Date lint (OPS-2 / W1-H time model). Errors: the call-site sweep has landed.
    // The selectors live in src/lib/time/lintRules.mjs so the rules and their test stay in one place. Use the helpers in src/lib/time instead.
    // Tests are exempt: they build fixtures from fixed instants on purpose.
    files: ['src/**/*.{ts,tsx}', 'supabase/functions/**/*.ts'],
    ignores: ['**/*.test.{ts,tsx}', 'src/test/**', 'supabase/functions/**/testing.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...DATE_LINT_RULES],
    },
  },
  {
    // The deploy base path is configurable (VITE_BASE). Hard-coded '/trips/' in app code breaks the day the site moves to the root.
    // ESLint keeps only the LAST definition of a rule for a file, so this block restates the date rules and adds the base-path rule.
    // src/lib/rewriteBase.ts is exempt: it holds the build-time placeholder base on purpose.
    // The rule shares one severity with the date rules.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'src/test/**', 'src/lib/rewriteBase.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...DATE_LINT_RULES,
        {
          selector: "Literal[value='/trips/']",
          message: "Do not hard-code the '/trips/' base path; the app can move to the site root. Use appPath() from src/lib/appPath or a router link.",
        },
      ],
    },
  },
  {
    // Icons are named by meaning through components/ui/Icon, the only place that draws from the icon set.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/ui/Icon/**'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'lucide-react', message: 'Use <Icon name="..." /> from components/ui. Add the drawing to components/ui/Icon/icons.ts.' }] }],
    },
  },
)
