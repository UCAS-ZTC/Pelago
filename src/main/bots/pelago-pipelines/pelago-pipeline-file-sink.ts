// Confined, atomic, symlink/junction-safe file writer for SOP Pipeline `write_file` sinks.
import { constants as fsConstants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, rename, stat, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { folderWorkspaceKey, parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { ZTC_SHARED_FOLDER_NAME } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot
} from '../pelago-org/pelago-exec-snapshot-store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder } from '../bot-home'
import { assertSafeSourceFilePath } from '../pelago-artifacts/pelago-artifact-source-reader'
import { pelagoPipelineSnapshotsRoot } from './pelago-pipeline-folder-snapshot'

const MAX_FILE_SINK_BYTES = 256 * 1024
const FORBIDDEN_SEGMENTS = new Set([
  '.git',
  '.github',
  '.vscode',
  '.husky',
  '.agents',
  '.claude',
  '.codex',
  '.cursor',
  '.gemini',
  '.orca',
  '.ssh',
  'node_modules',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.gitmodules',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock'
])

function isInsideRoot(rootReal: string, candidate: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  if (normCand === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normCand.startsWith(prefix)
}

function assertSafeRelativeSinkPath(relPath: string): string[] {
  assertSafeSourceFilePath(relPath)
  if (isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) {
    throw new Error('Pipeline write_file sink requires a relative path inside the workspace.')
  }
  const normalized = relPath.replace(/\\/g, '/')
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 0) {
    throw new Error('Pipeline write_file sink path must not be empty.')
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error('Pipeline write_file sink path cannot contain "." or ".." segments.')
    }
    const lower = seg.toLowerCase()
    if (FORBIDDEN_SEGMENTS.has(lower) || lower === '.env' || lower.startsWith('.env.')) {
      throw new Error(`Pipeline write_file sink cannot write into protected path segment "${seg}".`)
    }
  }
  return segments
}

async function resolveSafeSinkRoot(
  runtime: OrcaRuntimeService,
  worktreeId: string | null,
  workspaceRootOverride?: string
): Promise<{
  rootReal: string
  normalizedWorktreeId: string | null
  isMainWorktree: boolean
}> {
  const botsRoot = resolve(botsRootFolder())
  const botsRootReal = await realpath(windowsFsPath(botsRoot)).catch(() => botsRoot)
  if (workspaceRootOverride?.trim()) {
    const snapRoot = resolve(pelagoPipelineSnapshotsRoot())
    const snapRootReal = await realpath(windowsFsPath(snapRoot)).catch(() => snapRoot)
    const overrideReal = resolve(await realpath(windowsFsPath(workspaceRootOverride)))
    if (!isInsideRoot(snapRootReal, overrideReal) || isInsideRoot(botsRootReal, overrideReal)) {
      throw new Error(
        'Pipeline write_file sink refused: snapshot override root is outside Pelago snapshot storage.'
      )
    }
    return { rootReal: overrideReal, normalizedWorktreeId: null, isMainWorktree: false }
  }
  if (worktreeId) {
    const parsed = parseWorkspaceKey(worktreeId)
    let matchedPath: string | undefined
    let normalizedWorktreeId: string | null = null
    let isMainWorktree = false
    if (parsed?.type === 'folder') {
      const folder = runtime
        .listFolderWorkspaces?.()
        .find((entry) => entry.id === parsed.folderWorkspaceId)
      const isBotHome = runtime.bots
        .list()
        .some(
          (b) =>
            b.folderWorkspaceId === parsed.folderWorkspaceId ||
            folderWorkspaceKey(b.folderWorkspaceId) === worktreeId
        )
      if (folder && !folder.isArchived && !folder.orcadRetained && !folder.connectionId && !isBotHome) {
        matchedPath = folder.folderPath
        isMainWorktree = true
      }
    } else {
      const targetId = parsed?.type === 'worktree' ? parsed.worktreeId : worktreeId
      const { worktrees } = await runtime
        .listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
        .catch(() => ({ worktrees: [] }))
      const wt = worktrees.find((entry) => entry.id === targetId || entry.id === worktreeId)
      if (wt && !wt.isArchived && (!wt.hostId || wt.hostId === LOCAL_EXECUTION_HOST_ID)) {
        matchedPath = wt.path
        normalizedWorktreeId = wt.id
        isMainWorktree = wt.isMainWorktree === true
      }
    }
    if (!matchedPath) {
      throw new Error(
        `Pipeline write_file sink refused: worktree "${worktreeId}" could not be resolved to an active workspace.`
      )
    }
    const realRoot = resolve(await realpath(windowsFsPath(matchedPath)))
    if (isInsideRoot(botsRootReal, realRoot)) {
      throw new Error(
        'Pipeline write_file sink refused: target workspace resolves inside internal Pelago bots directory.'
      )
    }
    return { rootReal: realRoot, normalizedWorktreeId, isMainWorktree }
  }
  const exportsDir = resolve(botsRoot, ZTC_SHARED_FOLDER_NAME, 'exports')
  await mkdir(windowsFsPath(exportsDir), { recursive: true })
  return {
    rootReal: resolve(await realpath(windowsFsPath(exportsDir))),
    normalizedWorktreeId: null,
    isMainWorktree: false
  }
}

async function ensureNoSymlinkChain(
  rootReal: string,
  segments: readonly string[]
): Promise<string> {
  let current = rootReal
  for (let i = 0; i < segments.length - 1; i += 1) {
    const next = join(current, segments[i]!)
    try {
      const st = await lstat(windowsFsPath(next))
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing to traverse symbolic link "${segments[i]}" in write_file sink.`)
      }
      if (!st.isDirectory()) {
        throw new Error(`Path component "${segments[i]}" is not a directory.`)
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        throw err
      }
      await mkdir(windowsFsPath(next))
    }
    const realNext = resolve(await realpath(windowsFsPath(next)))
    if (!isInsideRoot(rootReal, realNext)) {
      throw new Error('Pipeline write_file sink escaped workspace boundary.')
    }
    current = realNext
  }
  return join(current, segments.at(-1)!)
}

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
