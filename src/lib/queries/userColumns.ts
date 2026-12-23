/**
 * The columns of a person that the trip screens show next to what they did (the payer of an expense, who voted, who picked an option, who claimed a line): a name and a
 * picture, and `deleted_at` so that a deleted account is never offered in a picker. Nothing else of anybody is read from the `users` table: the last step of the fourth
 * database batch refuses it (usersColumns.test.ts). Your own whole row comes from myProfile.ts; other people's addresses and payment details from the functions that decide
 * who may see them.
 */
export const USER_PUBLIC_COLUMNS = 'id, full_name, first_name, avatar_url, avatar_data, deleted_at'
