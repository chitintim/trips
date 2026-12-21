// The "date lint": ESLint no-restricted-syntax selectors that flag the banned ways of handling dates. They are the machine-readable half of the
// time model (docs/TIME.md); eslint.config.js spreads `DATE_LINT_RULES` into a `no-restricted-syntax` entry:
//
//   import { DATE_LINT_RULES } from './src/lib/time/lintRules.mjs'
//   ...  rules: { 'no-restricted-syntax': ['warn', ...DATE_LINT_RULES] }       // 'error' once the call-site sweep (W2-D) has landed
//
// Each entry is { selector, message }. The first two are exactly the selectors the plan names; the others catch the same mistake spelled another way.
// The messages say what to write instead. Kept as plain data so the test (lintRules.test.ts) can run them against real code.

export const DATE_LINT_RULES = [
  {
    // new Date().toISOString().slice(0, 10) is the UTC date: yesterday for part of every day east of Greenwich
    selector: "CallExpression[callee.property.name='slice'] > MemberExpression[object.callee.property.name='toISOString']",
    message: "toISOString().slice(...) is the UTC date, not the person's or the trip's date. Use todayLocal() (form defaults) or tripToday(trip, now) from src/lib/time.",
  },
  {
    selector: "CallExpression[callee.property.name=/^(split|substring|substr)$/] > MemberExpression[object.callee.property.name='toISOString']",
    message: "Cutting a date out of toISOString() gives the UTC date. Use todayLocal() (form defaults) or tripToday(trip, now) from src/lib/time.",
  },
  {
    // new Date(trip.start_date): a YYYY-MM-DD string is read as midnight UTC, a day early west of Greenwich
    selector: "NewExpression[callee.name='Date'][arguments.0.type='MemberExpression'][arguments.0.property.name=/_date$|^date$|start_date|end_date|due_date|payment_date/]",
    message: "new Date(<date column>) reads midnight UTC and prints a day early west of Greenwich. Format with formatDay / formatDate / formatDateRange, and compare with diffDays / isOverdue (src/lib/time).",
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.0.type='Literal'][arguments.0.value=/^\\d{4}-\\d{2}-\\d{2}$/]",
    message: "new Date('YYYY-MM-DD') reads midnight UTC. Keep the string and use parseYmd / formatDay / replyByInstant (src/lib/time).",
  },
]
