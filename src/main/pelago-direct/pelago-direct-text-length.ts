// Text length for file tool results.

/** Models often need the length of a text; without it they count with a shell command, which asks the owner. */
export function describeTextLength(text: string): string {
  const characters = [...text].filter((char) => char.trim()).length
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  return `${characters} characters without spaces${han > 0 ? `, ${han} of them Chinese` : ''}`
}
