// A model reads and writes lines that end in LF. A file from a Windows checkout ends them in CRLF, so its text is
// matched and written in the file's own way: else no passage of two lines is ever found, and an edit leaves both
// kinds in one file.
import { splitHashlineLinesWithEol } from './pelago-direct-hashline-format'

/** `text` with the line endings most lines of `file` have; as it is when the file has fewer than two lines. */
export function withLineEndingsOf(file: string, text: string): string {
  return file.includes('\n')
    ? text.replace(/\r?\n/g, splitHashlineLinesWithEol(file).dominantEol)
    : text
}
