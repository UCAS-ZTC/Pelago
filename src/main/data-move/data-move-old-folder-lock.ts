// The lock that keeps earlier versions out of the old folders while this one runs. Electron-free: the
// settings let go of it before the folders are deleted.
import { lockOldFolders, type DataMoveLock } from './data-move-lock'
import type { DataMovePlan } from './data-move-plan'

let lock: DataMoveLock | null = null

/** Throws `pelago-running` when an earlier version holds it. */
export function holdOldFolders(plan: DataMovePlan): void {
  lock = lockOldFolders(plan)
  process.once('exit', releaseOldFolders)
}

export function releaseOldFolders(): void {
  lock?.release()
  lock = null
}
