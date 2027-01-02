// The few operations on the disk that can go wrong while a company is copied. Tests put a full disk or
// a held file in their place; everything else in the mover works on real folders.
import { createHash } from 'node:crypto'
import { link, open, rename, rm, statfs, symlink } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { renameFileWithWindowsRetryAsync } from '../../shared/file-write/windows-retry-file-operations'
import { errorCode } from './data-move-put-off'

const CHUNK_BYTES = 1024 * 1024
/** Small files come back with their content, so they are read once for the copy and the look inside. */
export const SMALL_FILE_BYTES = 1024 * 1024

export type CopiedContent = { hash: string; bytes: number; small: Buffer | null }

export type DataMoveDisk = {
  freeBytes: (folder: string) => Promise<number>
  /** Copies the content into a file that does not exist yet and waits until the disk has it. */
  copyContent: (from: string, to: string) => Promise<CopiedContent>
  hashOf: (path: string) => Promise<string>
  rename: (from: string, to: string) => Promise<void>
  hardLink: (existing: string, path: string) => Promise<void>
  makeLink: (target: string, path: string, kind: 'junction' | 'dir' | 'file') => Promise<void>
}

/** What Windows answers while another program has a file open. Elsewhere these are about rights. */
const HELD_CODES = process.platform === 'win32' ? ['EBUSY', 'EPERM', 'EACCES'] : ['EBUSY']
/** Ten seconds in all. A virus scanner or OneDrive lets go of a file sooner; a program that keeps it
 *  does not, and then the file is named to the owner. */
const LONGEST_ATTEMPTS = 14

export async function patiently<T>(
  work: () => Promise<T>,
  pause: (ms: number) => Promise<unknown> = wait
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work()
    } catch (error) {
      if (attempt >= LONGEST_ATTEMPTS || !HELD_CODES.includes(errorCode(error) ?? '')) {
        throw error
      }
      await pause(Math.min(1000, 50 * 2 ** (attempt - 1)))
    }
  }
}

async function copyContent(from: string, to: string): Promise<CopiedContent> {
  const source = await patiently(() => open(from, 'r'))
  try {
    // Never opened over something: a name here may be the same file as one in the old folder.
    const target = await open(to, 'wx', 0o600)
    const hash = createHash('sha256')
    let bytes = 0
    let small: Buffer[] | null = []
    try {
      const chunkBytes = Math.min(CHUNK_BYTES, (await source.stat()).size + 1)
      for (;;) {
        const buffer = Buffer.allocUnsafe(chunkBytes)
        const { bytesRead } = await source.read(buffer, 0, chunkBytes, null)
        if (bytesRead === 0) {
          break
        }
        const chunk = buffer.subarray(0, bytesRead)
        hash.update(chunk)
        let written = 0
        while (written < bytesRead) {
          written += (await target.write(chunk, written, bytesRead - written)).bytesWritten
        }
        bytes += bytesRead
        if (small && bytes <= SMALL_FILE_BYTES) {
          small.push(chunk)
        } else {
          small = null
        }
      }
      await target.sync()
    } finally {
      await target.close()
    }
    return { hash: hash.digest('hex'), bytes, small: small ? Buffer.concat(small) : null }
  } finally {
    await source.close()
  }
}

async function hashOf(path: string): Promise<string> {
  const source = await patiently(() => open(path, 'r'))
  try {
    const hash = createHash('sha256')
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES)
    for (;;) {
      const { bytesRead } = await source.read(buffer, 0, CHUNK_BYTES, null)
      if (bytesRead === 0) {
        return hash.digest('hex')
      }
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await source.close()
  }
}

export const realDataMoveDisk: DataMoveDisk = {
  freeBytes: async (folder) => {
    const { bavail, bsize } = await statfs(folder)
    return Number(bavail) * Number(bsize)
  },
  copyContent,
  hashOf,
  rename: async (from, to) => {
    await renameFileWithWindowsRetryAsync(from, to, () => true, { attempts: 12 })
  },
  hardLink: link,
  makeLink: symlink
}

/** Puts `text` in place of `path` by a rename: never into a file that may have a second name. */
export async function replaceFileText(path: string, text: string): Promise<void> {
  const temporary = `${path}.pelago-move`
  await patiently(() => rm(temporary, { force: true }))
  const handle = await open(temporary, 'wx', 0o600)
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await patiently(() => rename(temporary, path))
}
