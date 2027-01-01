// A mark in the source of a message Pelago writes: its text may hold words from outside the company. It is saved with
// the message, so a wait in the queue or a restart cannot lose it.
const MARK = ' (outside words)'

export const markOutsideWords = (source: string): string => `${source}${MARK}`

export const holdsOutsideWords = (source: string | undefined): boolean =>
  source?.endsWith(MARK) === true

export const withoutOutsideMark = (source: string): string =>
  source.endsWith(MARK) ? source.slice(0, -MARK.length) : source
