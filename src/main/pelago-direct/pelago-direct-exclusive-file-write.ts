// Kernel-atomic exclusive durable file publication (`link` + `O_CREAT|O_EXCL` fallback) for shared deliverables.
import { constants as fsConstants } from 'node:fs'
import { link, open, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { syncDirectory, writeFileDurable, writeTempFileDurable } from '../filesystem/durable-file-write'
import { isHardLinkUnsupported } from '../filesystem/hard-link-unsupported-error'

const NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0

export class SharedFileExistsRaceError extends Error {
  readonly targetPath: string
  constructor(targetPath: string) {
    super(`Shared file already exists: ${targetPath}`)
    this.name = 'SharedFileExistsRaceError'
    this.targetPath = targetPath
  }
}

/**
 * Publishes `payload` to `finalPath` durably without ever overwriting an existing destination.
 * Uses fsynced temp file + kernel-atomic `link()`, falling back to `O_CREAT | O_EXCL` on filesystems without hard links.
 */
export async function writeFileExclusiveDurable(
  tmpPath: string,
  finalPath: string,
  payload: string | Uint8Array,
  mode?: number
): Promise<'written' | 'exists'> {
  let tmpCreated = false
  try {
    await writeTempFileDurable(tmpPath, payload, mode)
    tmpCreated = true
    try {
      await link(tmpPath, finalPath)
      await syncDirectory(dirname(finalPath))
      return 'written'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return 'exists'
      }
      if (!isHardLinkUnsupported(error)) {
        throw error
      }
    }
    const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW_FLAG
    let handle: Awaited<ReturnType<typeof open>> | null = null
    try {
      handle = await open(finalPath, flags, mode)
      await handle.writeFile(payload, 'utf-8')
      await handle.sync()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return 'exists'
      }
      throw error
    } finally {
      await handle?.close().catch(() => undefined)
    }
    await syncDirectory(dirname(finalPath))
    return 'written'
  } finally {
    if (tmpCreated) {
      await unlink(tmpPath).catch(() => undefined)
    }
  }
}

/** Durably writes `payload`, throwing `SharedFileExistsRaceError` when `exclusive` is true and target already exists. */
export async function writeFileDurableOrExclusive(
  tmpPath: string,
  finalPath: string,
  payload: string | Uint8Array,
  exclusive: boolean,
  mode?: number
): Promise<void> {
  if (!exclusive) {
    await writeFileDurable(tmpPath, finalPath, payload, mode)
    return
  }
  const res = await writeFileExclusiveDurable(tmpPath, finalPath, payload, mode)
  if (res === 'exists') {
    throw new SharedFileExistsRaceError(finalPath)
  }
}
