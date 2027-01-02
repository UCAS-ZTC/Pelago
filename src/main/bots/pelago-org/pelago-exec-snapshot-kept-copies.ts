// Which saved copies are known to be whole, so that a command that relies on hundreds of them need not read each again.
// Only our own copies are trusted this way, never the file that is saved: on Windows the time of a file somebody still
// has open for writing may be old although its content is new.
import { lstat, utimes } from 'node:fs/promises'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

/** A copy that is relied on again counts as new, so that the clean-up takes others first. */
const COUNTS_AS_NEW_MS = 10 * 60_000

const known = new BoundedMap<string, string>({ maxEntries: 20_000 })

export type CopyStamp = { stamp: string; writtenAt: number }

/** Changes with every write to the copy, and when another file takes its place; null when there is none. */
export async function stampOfCopy(path: string): Promise<CopyStamp | null> {
  const info = await lstat(windowsFsPath(path), { bigint: true }).catch(() => null)
  return info?.isFile()
    ? {
        stamp: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':'),
        writtenAt: Number(info.mtimeMs)
      }
    : null
}

/** `found`: as it was before the copy was read and found whole, or right after it was written. */
export async function noteWholeCopy(path: string, found: CopyStamp | null): Promise<void> {
  let now = found
  if (found && Date.now() - found.writtenAt >= COUNTS_AS_NEW_MS) {
    const time = new Date()
    await utimes(windowsFsPath(path), time, time).catch(() => undefined)
    now = await stampOfCopy(path)
  }
  if (now) {
    known.set(path, now.stamp)
  }
}

export async function isWholeCopy(path: string): Promise<boolean> {
  const stamp = known.get(path)
  const found = stamp === undefined ? null : await stampOfCopy(path)
  if (found?.stamp !== stamp || !found) {
    return false
  }
  await noteWholeCopy(path, found)
  return true
}
