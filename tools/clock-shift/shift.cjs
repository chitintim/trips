/* eslint-disable */
// Moves the whole process's calendar: Date, Date.now and Intl's "format now" run CLOCK_SHIFT_MS milliseconds away from the machine's clock.
// Test tooling only (tools/clock-shift/run.mjs). The machine's clock is never touched; timers and performance.now() are left alone.
// Node: `--require` (NODE_OPTIONS, so child processes and workers follow). Deno: run.mjs prefixes `globalThis.__CLOCK_SHIFT_MS` and passes it to `--preload`.
;(function () {
  const shift = Number(globalThis.__CLOCK_SHIFT_MS ?? process.env.CLOCK_SHIFT_MS)
  if (!Number.isFinite(shift) || shift === 0 || globalThis.__clockShifted) return
  globalThis.__clockShifted = true
  const Real = globalThis.Date
  const realNow = Real.now.bind(Real)
  const now = () => realNow() + shift
  function Shifted(...args) {
    if (!new.target) return new Real(now()).toString()
    return Reflect.construct(Real, args.length ? args : [now()], new.target)
  }
  Shifted.prototype = Real.prototype
  Object.setPrototypeOf(Shifted, Real)
  Object.defineProperty(Shifted, 'now', { value: now, writable: true, configurable: true })
  Object.defineProperty(Shifted, 'name', { value: 'Date' })
  Real.prototype.constructor = Shifted
  globalThis.Date = Shifted
  const dtf = Intl.DateTimeFormat.prototype
  const format = Object.getOwnPropertyDescriptor(dtf, 'format').get
  Object.defineProperty(dtf, 'format', {
    configurable: true,
    get() {
      const bound = format.call(this)
      return (value) => bound(value === undefined ? now() : value)
    },
  })
  const parts = dtf.formatToParts
  dtf.formatToParts = function (value) {
    return parts.call(this, value === undefined ? now() : value)
  }
})()
