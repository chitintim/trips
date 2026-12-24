/** Smooth scrolling is movement: not for somebody who has asked their phone for less of it. */
export const scrollBehaviour = (): ScrollBehavior =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
