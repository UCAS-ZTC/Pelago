import { getRequiredStringFlag, getRequiredStringFlagAllowingEmpty } from './flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { STDIN_FIRST_BYTE_LIMIT_MS, readStdinChunks } from './stdin-first-byte-limit'

/** Reads `--<name>`, or stdin for `--<name>-stdin` so secrets stay out of argv and shell history. */
export async function getFlagOrStdinPayload(
  flags: Map<string, string | boolean>,
  name: 'text' | 'value',
  {
    allowEmptyStdin = false,
    trimTrailingNewline = false
  }: { allowEmptyStdin?: boolean; trimTrailingNewline?: boolean } = {}
): Promise<string> {
  const stdinFlag = `${name}-stdin`
  if (flags.has(stdinFlag)) {
    if (flags.has(name)) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Use either --${name} or --${stdinFlag}, not both`
      )
    }
    // No limit here: the reader may be waiting for someone to unlock a password manager.
    const raw = await readStdin('payload')
    // Secret readers (`pass`, `op read`, `echo`) end with a newline that breaks number/date inputs.
    const payload = trimTrailingNewline ? raw.replace(/\r?\n$/, '') : raw
    // An empty pipe usually means the secret reader failed; don't silently clear the field.
    if (payload.length === 0 && !allowEmptyStdin) {
      throw new RuntimeClientError('invalid_argument', `Missing ${name} from stdin`)
    }
    return payload
  }
  return name === 'value'
    ? getRequiredStringFlagAllowingEmpty(flags, name)
    : getRequiredStringFlag(flags, name)
}

/** The first-byte limit of the bot commands; `hint` says what to pipe or which flag to use instead. */
export function stdinFirstByteLimit(hint: string): { ms: number; nothingArrived: () => Error } {
  return {
    ms: STDIN_FIRST_BYTE_LIMIT_MS,
    nothingArrived: () =>
      new RuntimeClientError(
        'invalid_argument',
        `Nothing arrived on standard input within ${STDIN_FIRST_BYTE_LIMIT_MS / 1_000} seconds. ${hint}`
      )
  }
}

/** Reads all of stdin; with `hintWhenSilent` it gives up when nothing has arrived by the first-byte limit. */
export async function readStdin(label: string, hintWhenSilent?: string): Promise<string> {
  if (process.stdin.isTTY) {
    throw new RuntimeClientError('invalid_argument', `stdin ${label} requested but stdin is a TTY`)
  }
  const chunks: Buffer[] = []
  const limit = hintWhenSilent === undefined ? undefined : stdinFirstByteLimit(hintWhenSilent)
  for await (const chunk of readStdinChunks(process.stdin, limit)) {
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
