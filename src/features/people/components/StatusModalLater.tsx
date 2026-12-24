/** The reply sheet, fetched once the page is idle or on the first tap (pages/TripDetailPreload): opening a trip does not pay for it. */
import { laterSheet } from '../../../components/ui/later'

export const StatusModalLater = laterSheet(() => import('./StatusModal').then((m) => m.StatusModal), { title: 'Are you coming?' })
