// One file from or to a signed-in server, over SFTP. The bytes are checked on this computer, before or after.
import { posix } from 'node:path'
import type { Client, SFTPWrapper, Stats } from 'ssh2'
import { PelagoComputerError } from './pelago-computer-sign-in'

export const MAX_COPY_BYTES = 100 * 1024 * 1024
const CHUNK_BYTES = 32 * 1024
/** Each chunk waits for its answer, so on a distant server one after another would take minutes. */
const CHUNKS_AT_ONCE = 32

type Callback<T> = (error: Error | null | undefined, value: T) => void

const answered = <T>(ask: (done: Callback<T>) => void): Promise<T> =>
  new Promise((resolve, reject) => {
    ask((error, value) => {
      if (error) {
        reject(error)
      } else {
        resolve(value)
      }
    })
  })

/** SFTP starts in the account's home folder and knows no `~`. */
const remotePath = (path: string): string =>
  path === '~' ? '.' : path.startsWith('~/') ? path.slice(2) || '.' : path

const statOf = (sftp: SFTPWrapper, path: string): Promise<Stats | null> =>
  answered<Stats>((done) => sftp.stat(path, done)).catch(() => null)

async function inChunks(
  size: number,
  signal: AbortSignal,
  move: (offset: number, length: number) => Promise<void>
): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < size) {
      signal.throwIfAborted()
      const offset = next
      const length = Math.min(CHUNK_BYTES, size - offset)
      next += length
      await move(offset, length)
    }
  }
  await Promise.all(Array.from({ length: CHUNKS_AT_ONCE }, worker))
}

async function withFiles<T>(
  client: Client,
  signal: AbortSignal,
  work: (sftp: SFTPWrapper) => Promise<T>
): Promise<T> {
  let sftp: SFTPWrapper | null = null
  let giveUp: (error: Error) => void = () => undefined
  const lost = new Promise<never>((_resolve, reject) => (giveUp = reject))
  const onLost = (): void => giveUp(new PelagoComputerError('lost'))
  const onStop = (): void => giveUp(new Error('Stopped before the file was copied whole.'))
  client.once('close', onLost)
  signal.addEventListener('abort', onStop, { once: true })
  if (signal.aborted) {
    onStop()
  }
  try {
    return await Promise.race([
      lost,
      (async () => {
        sftp = await answered<SFTPWrapper>((done) => client.sftp(done))
        return await work(sftp)
      })()
    ])
  } finally {
    client.off('close', onLost)
    signal.removeEventListener('abort', onStop)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: set inside the closure above.
    ;(sftp as SFTPWrapper | null)?.end()
  }
}

/** Replaces a file of that name. A folder as the target takes the file under its own name. */
export function sendFile(
  client: Client,
  input: { bytes: Uint8Array; name: string; to: string; signal: AbortSignal }
): Promise<{ path: string; replaced: boolean }> {
  return withFiles(client, input.signal, async (sftp) => {
    const target = remotePath(input.to)
    const isFolder = target.endsWith('/') || (await statOf(sftp, target))?.isDirectory() === true
    const path = isFolder ? posix.join(target, input.name) : target
    const replaced = (await statOf(sftp, path)) !== null
    const bytes = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength)
    const handle = await answered<Buffer>((done) => sftp.open(path, 'w', done))
    await inChunks(bytes.length, input.signal, (offset, length) =>
      answered<void>((done) => sftp.write(handle, bytes, offset, length, offset, (error) => done(error, undefined)))
    )
    await answered<void>((done) => sftp.close(handle, (error) => done(error, undefined)))
    return { path, replaced }
  })
}

export function fetchFile(
  client: Client,
  input: { from: string; signal: AbortSignal }
): Promise<Uint8Array> {
  return withFiles(client, input.signal, async (sftp) => {
    const path = remotePath(input.from)
    const stat = await answered<Stats>((done) => sftp.stat(path, done))
    if (!stat.isFile()) {
      throw new Error(`"${input.from}" is not a file. Pack a folder into one file on the server first.`)
    }
    if (stat.size > MAX_COPY_BYTES) {
      throw new Error(`"${input.from}" is over ${MAX_COPY_BYTES / 1024 / 1024} MB.`)
    }
    const bytes = Buffer.alloc(stat.size)
    const handle = await answered<Buffer>((done) => sftp.open(path, 'r', done))
    await inChunks(bytes.length, input.signal, async (start, length) => {
      // A server may give less than it was asked for.
      for (let done = 0; done < length; ) {
        const read = await new Promise<number>((resolve, reject) => {
          sftp.read(handle, bytes, start + done, length - done, start + done, (error, count) =>
            error ? reject(error) : resolve(count)
          )
        })
        if (read === 0) {
          throw new Error(`"${input.from}" changed while it was copied. Try again.`)
        }
        done += read
      }
    })
    await answered<void>((done) => sftp.close(handle, (error) => done(error, undefined)))
    return bytes
  })
}
