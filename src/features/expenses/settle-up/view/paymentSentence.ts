/** "You / pay Sam", "Sam / pays you", "Sam / pays Alex" (past tense once it has been sent). */
export function paymentSentence(from: string, to: string, fromMe: boolean, toMe: boolean, sent: boolean): { who: string; does: string } {
  const verb = sent ? 'paid' : fromMe ? 'pay' : 'pays'
  return { who: fromMe ? 'You' : from, does: `${verb} ${toMe ? 'you' : to}` }
}
