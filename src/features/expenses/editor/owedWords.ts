import type { Owed } from './OwedList'

export const owedTitle = (owed: Pick<Owed, 'money'>) => (owed.money ? 'This changes what others owe' : 'Something changed while you were editing')
