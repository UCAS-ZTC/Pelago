// Before anything is written: is there room, is it a disk of this computer, and is the target free?
import { lstat, readdir, rmdir, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { checkVolume, type VolumeVerdict } from '../filesystem/local-volume-check'
import type { DataMoveDisk } from './data-move-disk'
import type { DataMoveEntry } from './data-move-list'
import type { DataMovePlan } from './data-move-plan'
import { DataMovePutOff, isMissingFile } from './data-move-put-off'

const GIGABYTE = 1024 ** 3

export type DataMoveVolumes = (path: string) => Promise<VolumeVerdict | null>

export const volumesOfThisComputer: DataMoveVolumes = (path) => checkVolume(path)

/** The nearest folder above `path` that exists. */
async function existing(path: string): Promise<string> {
  for (let at = path; ; at = dirname(at)) {
    if (dirname(at) === at || (await stat(at).catch(() => null))) {
      return at
    }
  }
}

/** A network drive or a folder that is itself a link: nothing is begun there. */
export async function assertPlacesAreUsable(
  plan: DataMovePlan,
  volumes: DataMoveVolumes
): Promise<void> {
  for (const root of plan.roots) {
    const stats = await lstat(root.from).catch((error: unknown) => {
      if (isMissingFile(error)) {
        return null
      }
      throw new DataMovePutOff('file-unreadable', root.from, { cause: error })
    })
    if (stats?.isSymbolicLink()) {
      throw new DataMovePutOff('folder-is-a-link', root.from)
    }
    for (const path of [root.from, root.to]) {
      const verdict = await volumes(await existing(path))
      if (verdict === 'network') {
        throw new DataMovePutOff('not-a-local-disk', path)
      }
    }
  }
}

/** Something without our mark lies where the new folder belongs. It is never merged or written over. */
export async function assertTargetsAreFree(plan: DataMovePlan): Promise<void> {
  for (const root of plan.roots) {
    const names = await readdir(root.to).catch((error: unknown) => {
      if (isMissingFile(error)) {
        return null
      }
      throw new DataMovePutOff('target-exists', root.to, { cause: error })
    })
    if (names !== null && names.length > 0) {
      throw new DataMovePutOff('target-exists', root.to)
    }
  }
}

/** An empty folder in the place of the target; Windows does not rename over it. */
export async function removeEmptyTarget(folder: string): Promise<void> {
  await rmdir(folder).catch((error: unknown) => {
    if (!isMissingFile(error)) {
      throw new DataMovePutOff('target-exists', folder, { cause: error })
    }
  })
}

export type DataMoveRoom = { needed: number; free: number; enough: boolean }

/** The copy, a tenth more and one gigabyte, on each disk that gets a part of it. */
export async function roomFor(
  plan: DataMovePlan,
  entries: readonly DataMoveEntry[],
  alreadyCopied: number,
  disk: Pick<DataMoveDisk, 'freeBytes'>
): Promise<DataMoveRoom> {
  const disks = new Map<string, { bytes: number; folder: string }>()
  for (const [index, root] of plan.roots.entries()) {
    const folder = await existing(root.to)
    const device = String((await stat(folder)).dev)
    const bytes = entries.reduce(
      (sum, entry) =>
        sum + (entry.root === index && !entry.shared && !entry.sameAs ? entry.size : 0),
      0
    )
    const known = disks.get(device)
    disks.set(device, { bytes: bytes + (known?.bytes ?? 0), folder })
  }
  let tightest: DataMoveRoom | null = null
  for (const { bytes, folder } of disks.values()) {
    const needed = Math.max(0, Math.ceil(bytes * 1.1) - alreadyCopied) + GIGABYTE
    const free = await disk.freeBytes(folder)
    const room = { needed, free, enough: free >= needed }
    if (!tightest || room.free - room.needed < tightest.free - tightest.needed) {
      tightest = room
    }
  }
  return tightest ?? { needed: 0, free: 0, enough: true }
}
