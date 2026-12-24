// Confined, atomic, symlink/junction-safe file writer for SOP Pipeline `write_file` sinks.
import { constants as fsConstants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, open, rename, stat, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot
} from '../pelago-org/pelago-exec-snapshot-store'
import {
  assertSafeRelativeSinkPath,
  ensureNoSymlinkChain,
  isInsideRoot,
  resolveSafeSinkRoot
} from './pelago-pipeline-file-sink-paths'

const MAX_FILE_SINK_BYTES = 256 * 1024

/** Writes rendered pipeline output safely into the active workspace or `_shared/exports` (owner-only). */
export async function writePipelineSinkFile(args: {
  runtime: OrcaRuntimeService
  worktreeId: string | null
  workspaceRootOverride?: string
  actsForOwner: boolean
  relativePath: string
  content: string
  mode: 'overwrite' | 'append'
}): Promise<string> {
  if (!args.actsForOwner) {
    throw new Error('Only owner-authorized pipeline runs can execute write_file sinks.')
  }
  const segments = assertSafeRelativeSinkPath(args.relativePath.trim())
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const safeContent = scrubDirectToolText(args.content, vaultSecrets)
  const contentBytes = Buffer.byteLength(safeContent, 'utf8')
  if (contentBytes > MAX_FILE_SINK_BYTES) {
    throw new Error(
      `Pipeline write_file sink content exceeds ${MAX_FILE_SINK_BYTES} byte limit (${contentBytes} bytes).`
    )
  }

  const { rootReal, normalizedWorktreeId, isMainWorktree } = await resolveSafeSinkRoot(
    args.runtime,
    args.worktreeId,
    args.workspaceRootOverride
  )
  const targetPath = await ensureNoSymlinkChain(rootReal, segments)
  if (!isInsideRoot(rootReal, resolve(targetPath))) {
    throw new Error('Pipeline write_file sink target is outside allowed root.')
  }

  // Reject symlink or directory at target leaf and capture identity for TOCTOU verification.
  let leafIdentity: { dev: bigint; ino: bigint; size: number } | null = null
  try {
    const leafStat = await lstat(windowsFsPath(targetPath), { bigint: true })
    if (leafStat.isSymbolicLink() || !leafStat.isFile()) {
      throw new Error('Pipeline write_file sink refuses to overwrite symlinks or directories.')
    }
    leafIdentity = { dev: leafStat.dev, ino: leafStat.ino, size: Number(leafStat.size) }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }

  const relLabel = relative(rootReal, targetPath).replace(/\\/g, '/')
  const isWorktreeSink = Boolean(args.worktreeId)
  const beforeSnap = await capturePreMutationFileSnapshot({
    absPath: targetPath,
    displayPath: relLabel,
    zoneKind: isWorktreeSink ? 'worktree' : 'company_exports',
    worktreeId: normalizedWorktreeId,
    isMainWorktree
  }).catch(() => null)
  const existedBefore = leafIdentity !== null

  if (args.mode === 'append') {
    const preSize = leafIdentity?.size ?? 0
    if (preSize + contentBytes + 1 > MAX_FILE_SINK_BYTES) {
      throw new Error(
        `Appending would exceed ${MAX_FILE_SINK_BYTES} byte cap for "${segments.join('/')}".`
      )
    }
    let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND
    if (typeof fsConstants.O_NOFOLLOW === 'number') {
      flags |= fsConstants.O_NOFOLLOW
    }
    const handle = await open(windowsFsPath(targetPath), flags, 0o600)
    try {
      const fdStat = await handle.stat({ bigint: true })
      if (!fdStat.isFile()) {
        throw new Error('Pipeline write_file sink opened target is not a regular file.')
      }
      if (leafIdentity && (fdStat.dev !== leafIdentity.dev || fdStat.ino !== leafIdentity.ino)) {
        throw new Error('Pipeline write_file sink detected concurrent file replacement.')
      }
      const liveSize = Number(fdStat.size)
      if (liveSize + contentBytes + 1 > MAX_FILE_SINK_BYTES) {
        throw new Error(
          `Appending would exceed ${MAX_FILE_SINK_BYTES} byte cap for "${segments.join('/')}".`
        )
      }
      const payload = liveSize > 0 ? `\n${safeContent}` : safeContent
      await handle.writeFile(payload, 'utf8')
    } finally {
      await handle.close().catch(() => undefined)
    }
  } else {
    const tmpPath = join(dirname(targetPath), `.pelago-sink-${randomUUID().slice(0, 10)}.tmp`)
    let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
    if (typeof fsConstants.O_NOFOLLOW === 'number') {
      flags |= fsConstants.O_NOFOLLOW
    }
    const handle = await open(windowsFsPath(tmpPath), flags, 0o600)
    try {
      await handle.writeFile(safeContent, 'utf8')
    } finally {
      await handle.close().catch(() => undefined)
    }
    try {
      // Re-verify symlink chain & target leaf immediately before rename to close TOCTOU window.
      await ensureNoSymlinkChain(rootReal, segments)
      const preRenameStat = await lstat(windowsFsPath(targetPath)).catch((err: unknown) =>
        (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
      )
      if (preRenameStat && (preRenameStat.isSymbolicLink() || !preRenameStat.isFile())) {
        throw new Error('Pipeline write_file sink detected symlink or directory at target leaf.')
      }
      await rename(windowsFsPath(tmpPath), windowsFsPath(targetPath))
    } catch (err) {
      await unlink(windowsFsPath(tmpPath)).catch(() => undefined)
      throw err
    }
  }

  const finalStat = await stat(windowsFsPath(targetPath)).catch(() => null)
  const afterSnap = await capturePostMutationFileState({
    absPath: targetPath,
    displayPath: relLabel,
    zoneKind: isWorktreeSink ? 'worktree' : 'company_exports',
    worktreeId: normalizedWorktreeId,
    op: existedBefore ? 'overwrite' : 'create'
  }).catch(() => null)
  await args.runtime.pelagoOrg
    ?.recordAudit({
      actorKind: 'owner',
      action: 'exec.file_write',
      targetId: relLabel.slice(0, 180),
      summary: `${existedBefore ? 'Updated' : 'Created'} pipeline export ${relLabel}`.slice(0, 220),
      reason:
        beforeSnap?.snapshotOmittedReason === 'main_worktree'
          ? 'Main worktree change (irreversible)'
          : beforeSnap?.irreversible
            ? 'Snapshot exceeded 2 MB limit (irreversible)'
            : null,
      beforeJson: beforeSnap ? JSON.stringify(beforeSnap) : null,
      afterJson: afterSnap ? JSON.stringify(afterSnap) : null
    })
    ?.catch(() => undefined)
  return `Wrote ${relLabel} (${finalStat?.size ?? contentBytes} bytes)`
}
