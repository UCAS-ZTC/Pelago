import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { RuntimeClientError } from '../runtime/connection/types'

function toInvalidFlagFileError(
  flag: string,
  filePath: string,
  error: unknown
): RuntimeClientError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined
  const detail =
    code === 'ENOENT'
      ? 'file not found'
      : code === 'EISDIR'
        ? 'path is a directory'
        : code === 'EACCES' || code === 'EPERM'
          ? 'permission denied'
          : error instanceof Error
            ? error.message
            : String(error)
  return new RuntimeClientError('invalid_argument', `Could not read ${flag} "${filePath}": ${detail}`)
}

/** Reads a UTF-8 file passed via a CLI flag synchronously, converting fs errors into `invalid_argument`. */
export function readUtf8FlagFileSync(filePath: string, flag: string): string {
  try {
    return readFileSync(filePath, 'utf8')
  } catch (error) {
    throw toInvalidFlagFileError(flag, filePath, error)
  }
}

/** Reads a UTF-8 file passed via a CLI flag asynchronously, converting fs errors into `invalid_argument`. */
export async function readUtf8FlagFile(filePath: string, flag: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    throw toInvalidFlagFileError(flag, filePath, error)
  }
}
