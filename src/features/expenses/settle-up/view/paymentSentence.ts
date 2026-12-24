/** "You / pay Sam", "Sam / pays you", "Sam / pays Alex" ("sent" until it is confirmed, then "paid"). */
export function paymentSentence(from: string, to: string, fromMe: boolean, toMe: boolean, sent: boolean, confirmed = false): { who: string; does: string } {
  const verb = sent ? (confirmed ? 'paid' : 'sent') : fromMe ? 'pay' : 'pays'
  return { who: fromMe ? 'You' : from, does: `${verb} ${toMe ? 'you' : to}` }
}
