// Backup rotation factory and shutdown drainage helper for ProfileStateWorkerAuthority.
import { ProfileStateBackupRotation } from './backup/profile-state-backup-rotation'
import { runProfileStateBackupWorker } from './backup/profile-state-backup-worker'
import type { ProfileStateWriteWorkerClient } from './writer/profile-state-writer-worker-client'
import type { ProfileStateWriterInitialization } from './writer/profile-state-writer-protocol'

export type ProfileStateWorkerAuthorityOptions = {
  workerPath?: string
  backupWorkerPath?: string
  onFailure?: (error: Error) => void
  onSaveDelayChanged?: (delayed: boolean) => void
  /** Close the writer thread after this long without a command; the next one reopens it (~22 ms). */
  writerIdleStopMs?: number
}

export function createProfileStateBackupRotation(
  initialization: Pick<ProfileStateWriterInitialization, 'databasePath' | 'profileId'>,
  backupWorkerPath: string | undefined
): ProfileStateBackupRotation {
  return new ProfileStateBackupRotation(
    initialization.databasePath,
    initialization.profileId,
    Date.now,
    (job, signal) => runProfileStateBackupWorker(job, { workerPath: backupWorkerPath, signal })
  )
}

export async function drainProfileStateAuthorityClose(input: {
  backups: ProfileStateBackupRotation
  stopping: Promise<void> | undefined
  getWriter: () => ProfileStateWriteWorkerClient | null
  refreshLegacyDocuments: boolean
}): Promise<void> {
  input.backups.stop()
  // A stop already under way owns the writer; let it finish before deciding what is left to close.
  const writerClosed = input.stopping
    ? input.stopping.then(() =>
        input.getWriter()?.close({ refreshLegacyDocuments: input.refreshLegacyDocuments })
      )
    : input.getWriter()?.close({ refreshLegacyDocuments: input.refreshLegacyDocuments })
  const settled = await Promise.allSettled([input.backups.drain(), writerClosed])
  for (const result of settled) {
    if (result.status === 'rejected') {
      throw result.reason
    }
  }
}
