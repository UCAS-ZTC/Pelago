// Nobody else may write the old folders while they are copied. Every version since 0.1.9 takes this lock
// file before it opens the data, and so does a server; taking it keeps all of them out.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  acquireOrcadInstanceLock,
  ORCAD_LOCK_FILE_NAME
} from '../orcad/instance-lock/orcad-instance-lock'
import { OrcadInstanceLockError } from '../orcad/instance-lock/orcad-data-root-privacy'
import type { DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'

export type DataMoveLock = { release: () => void }

/** The only thing the mover ever writes into the old folders. */
export function lockOldFolders(plan: DataMovePlan): DataMoveLock {
  const held: DataMoveLock[] = []
  const release = (): void => {
    for (const lock of held.splice(0)) {
      lock.release()
    }
  }
  try {
    for (const root of plan.roots) {
      // The home folder is locked only by a server that uses it as its data folder.
      if (root.roles.includes('data') || existsSync(join(root.from, ORCAD_LOCK_FILE_NAME))) {
        if (existsSync(root.from)) {
          // As a server, not as a desktop: a desktop may take the lock of another desktop, because it
          // has Electron's own lock first. The mover has not.
          held.push(acquireOrcadInstanceLock(root.from, { enforcePrivateDataRoot: false }))
        }
      }
    }
  } catch (error) {
    release()
    if (error instanceof OrcadInstanceLockError) {
      throw new DataMovePutOff(
        error.code === 'orcad_data_root_unusable' ? 'file-unreadable' : 'pelago-running',
        error.code,
        { cause: error }
      )
    }
    throw error
  }
  return { release }
}
