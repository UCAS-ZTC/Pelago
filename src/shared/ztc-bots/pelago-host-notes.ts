// Pelago writes notes for an employee into the text it works from, each as a line of its own in brackets. They are for the
// program and never for the owner.

/** At the end of every prompt of a schedule's run. */
export const RUN_RESULT_NOTE_START = '[Pelago: before you finish this scheduled run'

/** At the end of a message that another model took over, with what was done on it before. */
export const CARRY_ON_NOTE_HEAD = '[Pelago: another model carries on]'

/** A note may hold brackets itself, so it ends with its line. */
const NOTE_LINE_RE = /^[ \t]*\[Pelago: [^\n]*\][ \t]*$/gm

export const withoutHostNotes = (text: string): string =>
  `\n${text}`.split(`\n${CARRY_ON_NOTE_HEAD}\n`)[0]!.replace(NOTE_LINE_RE, '').replace(/\n{3,}/g, '\n\n').trim()
