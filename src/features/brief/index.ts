/**
 * Public surface of the brief feature. v2.1: the Brief TAB is gone: its content is sections of Today, so this barrel exports those sections plus the
 * data hook, and no tab config.
 */
export { OrganizerMessageCard, WhosInRow } from './components/BriefSections'
export { useBriefData } from './lib/useBriefData'
export type { BriefData } from './lib/useBriefData'
