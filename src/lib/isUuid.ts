/** The shape of every trip id. Anything else in an address is not a trip, and the database would refuse the question (22P02) rather than answer it. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (text: string): boolean => UUID.test(text)
