// A text of a command, written in it (`--body "..."`) or kept in a file (`--body-file notes.md`). The file is the
// way for a longer text: line breaks and quotes in a command do not survive every shell.
import { RuntimeClientError } from '../runtime/connection/types'
import { getOptionalStringFlag } from './flags'
import { readUtf8FlagFileSync } from './read-flag-file'

export function getTextOrFileFlag(
  flags: Map<string, string | boolean>,
  name: string
): string | undefined {
  const path = getOptionalStringFlag(flags, `${name}-file`)
  if (path === undefined) {
    return getOptionalStringFlag(flags, name)?.trim()
  }
  if (flags.has(name)) {
    throw new RuntimeClientError('invalid_argument', `Pass either --${name} or --${name}-file, not both.`)
  }
  const text = readUtf8FlagFileSync(path, `--${name}-file`).replace(/^\uFEFF/, '').trim()
  if (!text) {
    throw new RuntimeClientError('invalid_argument', `The file given with --${name}-file is empty.`)
  }
  return text
}
