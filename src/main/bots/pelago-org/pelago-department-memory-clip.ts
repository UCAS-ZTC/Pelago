// What of a department's MEMORY.md a chat is given when the file is longer than its share of the prompt.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

export const MAX_DEPARTMENT_MEMORY_CHARS = 4_000

const NOTE_START = /^[-*] /

/**
 * New notes are added at the end of the file, so the end is kept: cutting the end would hide every later lesson for
 * good. Whole notes only, and the reader is told how many older lines are left out.
 */
export function clipDepartmentMemory(
  text: string,
  maxChars: number = MAX_DEPARTMENT_MEMORY_CHARS
): string {
  if (text.length <= maxChars) {
    return text
  }
  const lines = text.split('\n')
  let start = lines.length
  let used = 0
  while (start > 0 && used + lines[start - 1]!.length + 1 <= maxChars) {
    start -= 1
    used += lines[start]!.length + 1
  }
  // A note may run over several lines: do not begin in the middle of one.
  const firstNote = lines.findIndex((line, index) => index >= start && NOTE_START.test(line))
  const from = firstNote === -1 ? start : firstNote
  const kept = lines.slice(from).join('\n').trim()
  if (!kept) {
    // One single note longer than the whole share: its beginning says what it is about.
    const last = lines.findLastIndex((line) => line.trim() !== '')
    return `${sliceAtCodeUnitLimit(lines[last] ?? '', maxChars)}\n...(truncated)`
  }
  const older = lines.slice(0, from).filter((line) => line.trim() !== '').length
  return `(${older} older ${older === 1 ? 'line' : 'lines'} of this MEMORY.md not shown)\n${kept}`
}
