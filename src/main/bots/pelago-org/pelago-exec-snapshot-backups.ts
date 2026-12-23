// Non-repo-polluting mode-0600 backup storage, quota pruning, and conflict-override audit recorder.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type {
  PelagoExecFileAfterSnapshot,
  PelagoExecFileBeforeSnapshot
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { assertWindowsUsableNewPath } from '../../filesystem/windows-entry-name'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { writeExclusiveSecureFile } from './pelago-exec-snapshot-blobs'

const BACKUP_STORE_MAX_TOTAL_BYTES = 64 * 1024 * 1024

function rollbackBackupsRootDir(): string {
  const base = hasAppEnvironment()
    ? getProfileUserDataPath()
    : join(tmpdir(), 'pelago-rollback-test-userdata')
  return join(base, 'pelago-rollback-backups')
}

async function pruneBackupStoreIfNeeded(rootDir: string): Promise<void> {
  try {
    const entries = await readdir(windowsFsPath(rootDir), { withFileTypes: true })
    const dirs: { abs: string; mtimeMs: number; size: number }[] = []
    let total = 0
    for (const d of entries) {
      if (!d.isDirectory()) {
        continue
      }
      const abs = join(rootDir, d.name)
      const files = await readdir(windowsFsPath(abs), { withFileTypes: true }).catch(() => [])
      let size = 0
      let mtimeMs = 0
      for (const f of files) {
        if (!f.isFile()) {
          continue
        }
        const st = await stat(windowsFsPath(join(abs, f.name))).catch(() => null)
        if (st) {
          size += st.size
          mtimeMs = Math.max(mtimeMs, st.mtimeMs)
        }
      }
      total += size
      dirs.push({ abs, mtimeMs, size })
    }
    if (total <= BACKUP_STORE_MAX_TOTAL_BYTES) {
      return
    }
    dirs.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const item of dirs) {
      if (total <= BACKUP_STORE_MAX_TOTAL_BYTES * 0.8) {
        break
      }
      await rm(windowsFsPath(item.abs), { recursive: true, force: true }).catch(() => undefined)
      total -= item.size
    }
  } catch {
    // Non-fatal pruning
  }
}

/** Stores a mode-0600 backup copy of the current conflicting file outside git worktrees so `git status` stays clean. */
export async function writeRollbackConflictBackup(
  auditId: string,
  displayPath: string,
  bytes: Buffer
): Promise<{ backupPath: string; backupDir: string; backupDisplayPath: string }> {
  const safeStamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const safeAudit = auditId.replaceAll(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'audit'
  const nonce = randomUUID().slice(0, 8)
  const rawName = basename(displayPath.replaceAll('\\', '/'))
    .replaceAll(/[^A-Za-z0-9._-]/g, '_')
    .replace(/[. ]+$/g, '')
  let safeName = rawName && rawName !== '.' && rawName !== '..' ? rawName.slice(0, 96) : 'file.bak'
  const folderName = `${safeStamp}-${safeAudit}-${nonce}`
  const rootDir = rollbackBackupsRootDir()
  const backupDir = join(rootDir, folderName)
  await mkdir(windowsFsPath(backupDir), { recursive: true, mode: 0o700 })
  let backupPath = join(backupDir, safeName)
  try {
    await assertWindowsUsableNewPath(backupPath)
  } catch {
    safeName = 'file.bak'
    backupPath = join(backupDir, safeName)
  }
  await writeExclusiveSecureFile(backupPath, bytes)
  void pruneBackupStoreIfNeeded(rootDir)
  return {
    backupPath,
    backupDir,
    backupDisplayPath: `pelago-rollback-backups/${folderName}/${safeName}`
  }
}

export async function recordConflictOverrideAudit(
  runtime: OrcaRuntimeService,
  input: {
    displayPath: string
    hasPayload: boolean
    workspaceBotId: string | null
    auditId?: string
    backupDisplayPath?: string
    preRollbackSnapshot: PelagoExecFileBeforeSnapshot
    postRestore: PelagoExecFileAfterSnapshot | null
  }
): Promise<string | undefined> {
  const recorded = await runtime.pelagoOrg
    .recordAudit({
      actorKind: 'owner',
      actorBotId: input.workspaceBotId,
      actorBotName: null,
      delegationId: null,
      action: input.hasPayload ? 'exec.file_write' : 'exec.file_delete',
      targetId: input.displayPath.slice(0, 180),
      summary: `Conflict-override rollback of ${input.displayPath}${input.backupDisplayPath ? ` (backup: ${input.backupDisplayPath})` : ''}`,
      reason: input.auditId
        ? `Backup-and-restore rollback of ${input.auditId}`
        : 'Backup-and-restore rollback',
      beforeJson: JSON.stringify(input.preRollbackSnapshot),
      afterJson: JSON.stringify({
        ...(input.postRestore ?? {
          kind: 'exec_file_after',
          op: input.hasPayload ? 'overwrite' : 'delete',
          existed: input.hasPayload
        }),
        conflictOverride: true,
        ...(input.auditId ? { rollbackOfAuditId: input.auditId } : {}),
        ...(input.backupDisplayPath ? { backupDisplayPath: input.backupDisplayPath } : {})
      })
    })
    .catch(() => null)
  return recorded?.auditId
}
