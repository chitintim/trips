/** The calendar link sheet, fetched once the page is idle or on the first tap (pages/TripDetailPreload). */
import { laterSheet } from '../../components/ui/later'

export const CalendarLinkSheetLater = laterSheet(() => import('./CalendarLinkPanel').then((m) => m.CalendarLinkSheet), { title: 'Add to your calendar' })
