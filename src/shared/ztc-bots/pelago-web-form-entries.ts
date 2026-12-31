// What a web form holds when an employee asks to send it. It is part of the request's preview, one entry a line, so
// chat apps show it as it stands and the window can list it on the sheet.
const HEADING = '\nFilled in:\n'
const LINE = '- '
/** Leaves room for the address and the title in the 1200 characters a request keeps. */
const LONGEST = 700

export type WebFormEntry = { label: string; value: string }

/** For the end of the preview; labels and values are single lines already freed of secrets. */
export function describeWebFormEntries(entries: readonly WebFormEntry[]): string {
  const lines: string[] = []
  let left = LONGEST
  for (const { label, value } of entries) {
    const line = `${LINE}${label.replace(/[\s:\uff1a*]+$/, '')}: ${value}`
    if (line.length > left) {
      break
    }
    left -= line.length
    lines.push(line)
  }
  const more = entries.length - lines.length
  return entries.length === 0
    ? ''
    : `${HEADING}${[...lines, ...(more > 0 ? [`(+${more} more)`] : [])].join('\n')}`
}

/** The entries of a request's preview as they were written, the last one saying how many are left out. */
export function readWebFormEntries(preview: unknown): string[] {
  const at = typeof preview === 'string' ? preview.indexOf(HEADING) : -1
  return at < 0 || typeof preview !== 'string'
    ? []
    : preview
        .slice(at + HEADING.length)
        .split('\n')
        .map((line) => (line.startsWith(LINE) ? line.slice(LINE.length) : line))
}
