// A move that cannot go on is put off: the old folders stay in force and Pelago starts as always.

/** Each reason has a sentence of its own in the window and in Settings. */
export type DataMovePutOffReason =
  | 'later'
  | 'pelago-running'
  | 'terminals-running'
  | 'no-space'
  | 'target-exists'
  | 'not-a-local-disk'
  | 'folder-is-a-link'
  | 'file-unreadable'
  | 'keeps-changing'
  | 'keys-do-not-open'
  | 'copy-differs'
  | 'failed'

export class DataMovePutOff extends Error {
  constructor(
    readonly reason: DataMovePutOffReason,
    /** A path or a short technical note for the report. Never a value from the data. */
    readonly detail: string | null = null,
    options?: { cause?: unknown }
  ) {
    super(detail ? `${reason}: ${detail}` : reason, options)
    this.name = 'DataMovePutOff'
  }
}

export const errorCode = (error: unknown): string | null =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null

export const isMissingFile = (error: unknown): boolean =>
  errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR'

/** Names the file, and tells a full disk from a file nobody may read. */
export function putOffForFile(error: unknown, path: string): DataMovePutOff {
  if (error instanceof DataMovePutOff) {
    return error
  }
  const code = errorCode(error)
  return new DataMovePutOff(
    code === 'ENOSPC' || code === 'EDQUOT' ? 'no-space' : 'file-unreadable',
    code ? `${path} (${code})` : path,
    { cause: error }
  )
}
