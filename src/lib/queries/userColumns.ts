/**
 * The columns of a person that the trip screens show next to what they did (the payer of an expense, who voted, who picked an option, who claimed a line).
 * Embedding `user:user_id (*)` copied the whole `users` row, including payment details, the site role and the email-notification setting, into every vote, selection and split.
 * The email is kept because screens fall back to it when someone has no name yet. Payment details are read only by Settle up, Record a payment
 * and the person's own payment sheet (features/expenses/settle-up/pay/usePayees.ts).
 */
export const USER_PUBLIC_COLUMNS = 'id, full_name, first_name, email, avatar_url, avatar_data'
