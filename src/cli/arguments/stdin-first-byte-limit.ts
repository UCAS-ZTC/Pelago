// Reads piped input with a limit on the wait for its first byte. No imports: the exit test runs this file in a bare Node.

/** Long enough for a slow program to start writing, short enough that an agent notices it piped nothing. */
export const STDIN_FIRST_BYTE_LIMIT_MS = 15_000
// The error is already printed by then; only a read the system cannot cancel still holds the process.
const EXIT_GRACE_MS = 1_000

export type StdinStream = AsyncIterable<unknown> & { isTTY?: boolean; destroy?: () => void }

/** Yields the stream's chunks. With a limit, an input that stays silent is closed and `nothingArrived` is thrown. */
export async function* readStdinChunks(
  stream: StdinStream,
  limit?: { ms: number; nothingArrived: () => Error }
): AsyncGenerator<Buffer> {
  const chunks = stream[Symbol.asyncIterator]()
  try {
    let next = await (limit ? firstChunk(stream, chunks, limit) : chunks.next())
    while (!next.done) {
      yield Buffer.isBuffer(next.value) ? next.value : Buffer.from(String(next.value))
      next = await chunks.next()
    }
  } finally {
    // A reader that stops early must not leave the pipe open.
    void chunks.return?.()?.catch(() => {})
  }
}

async function firstChunk(
  stream: StdinStream,
  chunks: AsyncIterator<unknown>,
  limit: { ms: number; nothingArrived: () => Error }
): Promise<IteratorResult<unknown>> {
  let timer: NodeJS.Timeout | undefined
  const silence = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(limit.nothingArrived())
      releaseStdin(stream)
    }, limit.ms)
  })
  try {
    return await Promise.race([chunks.next(), silence])
  } finally {
    clearTimeout(timer)
  }
}

/** Closes the input so the waiting read no longer keeps the process alive. */
function releaseStdin(stream: StdinStream): void {
  stream.destroy?.()
  if (stream === process.stdin) {
    setTimeout(() => process.exit(process.exitCode ?? 1), EXIT_GRACE_MS).unref()
  }
}
