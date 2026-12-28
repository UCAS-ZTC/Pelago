// Text length for file tool results.

const HEADING_LINE_RE = /^#{1,6}[ \t].*$/gm

function lengthOf(text: string): string {
  const characters = [...text].filter((char) => char.trim()).length
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  return `${characters} characters without spaces${han > 0 ? `, ${han} of them Chinese` : ''}`
}

/** Models often need the length of a text; without it they count with a shell command, which asks the owner.
 *  A length limit usually leaves the title out, so a text with headings gets both numbers. */
export function describeTextLength(text: string): string {
  const body = text.replace(HEADING_LINE_RE, '')
  const length =
    body === text ? lengthOf(text) : `${lengthOf(text)}; without heading lines: ${lengthOf(body)}`
  return `counted exactly, no need to recount: ${length}`
}
