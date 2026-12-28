// Finds sh here-documents: `<<EOF`, the lines that belong to it, and the line that closes it.

export type HereDocumentSign = {
  delimiter: string
  /** `<<-` lets the closing line start with tabs. */
  indented: boolean
  /** `$(...)` runs inside, unless the delimiter is quoted. */
  expands: boolean
  length: number
}

export function hereDocumentSign(text: string, index: number): HereDocumentSign | null {
  const pattern = /<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|(\\?)([A-Za-z_][\w.]*))/y
  pattern.lastIndex = index
  const found = pattern.exec(text)
  if (!found) {
    return null
  }
  const [whole, dash, single, double, escaped, bare] = found
  return {
    delimiter: (single ?? double ?? bare)!,
    indented: dash === '-',
    expands: bare !== undefined && !escaped,
    length: whole.length
  }
}

/** The closing line at or after `from`; null when there is none, as in `$((1<<n))`. */
export function hereDocumentEnd(
  text: string,
  { delimiter, indented }: HereDocumentSign,
  from: number
): { start: number; end: number } | null {
  let start = text[from - 1] === '\n' ? from : text.indexOf('\n', from) + 1
  while (start > 0 && start <= text.length) {
    const lineEnd = text.indexOf('\n', start)
    const end = lineEnd === -1 ? text.length : lineEnd
    const line = text.slice(start, end).replace(/\r$/, '')
    if ((indented ? line.replace(/^\t+/, '') : line) === delimiter) {
      return { start, end }
    }
    start = lineEnd + 1
  }
  return null
}
