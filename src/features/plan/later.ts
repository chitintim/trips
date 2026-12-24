import { laterSheet } from '../../components/ui/later'

/** The add form, fetched when first opened (or once the trip page is idle). */
export const AddToPlanSheet = laterSheet(() => import('./components/AddToPlanSheet').then((m) => m.AddToPlanSheet), { title: 'Add', size: 'lg' })
