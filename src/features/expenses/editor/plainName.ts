/** A person's name in a list of figures: without emoji. A name that is only emoji stays as it is. */
export function plainName(name: string): string {
  const plain = name.replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u{FE0F}|\u{200D}|\u{20E3}/gu, '').replace(/\s+/g, ' ').trim()
  return plain || name
}
