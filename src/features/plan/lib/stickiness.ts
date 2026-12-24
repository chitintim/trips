/**
 * How much of the window may stay stuck while the page scrolls under it (large text, small phones). A bar sticks only while it is at most a quarter
 * of the window and, with everything already stuck above it, at most three tenths; otherwise it scrolls away with the page, and its buttons with it.
 */
const OWN_SHARE = 0.25
const STACK_SHARE = 0.3

/** The trip header: a quarter of the window at most. Returns how far down it reaches when stuck (0 when it does not stick). */
export const stuckHeader = (height: number, windowHeight: number) => (height <= windowHeight * OWN_SHARE ? height : 0)

/** A bar under others: may `height` stick below `above` pixels of stuck bars? Not yet measured (0) counts as yes. */
export const maySitStuck = (height: number, above: number, windowHeight: number) =>
  height === 0 || (height <= windowHeight * OWN_SHARE && above + height <= windowHeight * STACK_SHARE)
