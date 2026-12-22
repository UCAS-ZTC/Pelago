// Bounded content-addressed file snapshot store & conflict-safe restore for execution-layer audit rollback.
import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoExecFileAfterSnapshot,
  PelagoExecFileBeforeSnapshot,
  PelagoRollbackDetail
} from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  isDescendantOrEqual,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableNewPath } from '../../filesystem/windows-entry-name'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { verifyDirectTargetBeforeMutate } from '../../pelago-direct/pelago-direct-file-io'
import {
  assertSafeRelativeSegments,
  canonicalAcrossWsl
} from '../../pelago-direct/pelago-direct-path-primitives'
import {
  assertNoSymlinkBetween,
  ensureSandboxedParentDir
} from '../../pelago-direct/pelago-direct-path-sandbox'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { hasProtectedWritableExternalPath } from '../../pelago-direct/pelago-direct-writable-allowlist'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { BotGroupStore } from '../bot-group-store'
import {
  pelagoCompanyDeliverablesDir,
  pelagoCompanyExportsDir,
  pelagoDepartmentDeliverablesDir
} from '../pelago-shared-deliverables'

export const BLOB_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024
const BLOB_STORE_MAX_TOTAL_BYTES = 256 * 1024 * 1024
const BLOB_ID_PATTERN = /^[a-f0-9]{64}$/

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function rollbackBlobsDir(): string {
  const base = hasAppEnvironment()
    ? getProfileUserDataPath()
    : join(tmpdir(), 'pelago-rollback-test-userdata')
  return join(base, 'pelago-rollback-blobs')
}

function normalizeWorktreeId(raw: string | null | undefined): string | null {
  if (!raw?.trim()) {
    return null
  }
  const parsed = parseWorkspaceKey(raw.trim())
  if (parsed?.type === 'folder') {
    return null
  }
  return parsed?.type === 'worktree' ? parsed.worktreeId : raw.trim()
}

async function readRegularFileBytesSafe(
  absPath: string,
  maxBytes: number
): Promise<
  | { kind: 'missing' }
  | { kind: 'oversized'; byteLength: number }
  | { kind: 'ok'; bytes: Buffer; sha256: string }
> {
  const fsTarget = windowsFsPath(absPath)
  const info = await lstat(fsTarget, { bigint: true }).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!info) {
    return { kind: 'missing' }
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new InvalidArgumentError(`Refusing to access non-regular file "${basename(absPath)}".`)
  }
  const declaredSize = Number(info.size)
  if (declaredSize > maxBytes) {
    return { kind: 'oversized', byteLength: declaredSize }
  }
  const openFlags =
    fsConstants.O_RDONLY | (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0)
  const fh = await open(fsTarget, openFlags)
  try {
    const fdStat = await fh.stat({ bigint: true })
    if (!fdStat.isFile()) {
      throw new InvalidArgumentError(`Target "${basename(absPath)}" is no longer a regular file.`)
    }
    if (fdStat.dev !== info.dev || fdStat.ino !== info.ino) {
      throw new InvalidArgumentError(`Detected concurrent file replacement on "${basename(absPath)}".`)
    }
    const fdSize = Number(fdStat.size)
    if (fdSize > maxBytes) {
      return { kind: 'oversized', byteLength: fdSize }
    }
    const buf = Buffer.allocUnsafe(fdSize)
    let offset = 0
    while (offset < fdSize) {
      const { bytesRead } = await fh.read(buf, offset, fdSize - offset, offset)
      if (bytesRead <= 0) {
        break
      }
      offset += bytesRead
    }
    const bytes = offset === fdSize ? buf : buf.subarray(0, offset)
    return { kind: 'ok', bytes, sha256: sha256Hex(bytes) }
  } finally {
    await fh.close().catch(() => undefined)
  }
}

async function writeExclusiveSecureFile(destPath: string, bytes: Buffer): Promise<void> {
  const fsDest = windowsFsPath(destPath)
  const tmpPath = windowsFsPath(join(dirname(destPath), `.pelago-tmp-${randomUUID().slice(0, 12)}.tmp`))
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0)
  const fh = await open(tmpPath, flags, 0o600)
  try {
    await fh.writeFile(bytes)
    await fh.sync().catch(() => undefined)
  } finally {
    await fh.close().catch(() => undefined)
  }
  try {
    await rename(tmpPath, fsDest)
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

async function enforceBlobStoreQuota(dir: string): Promise<void> {
  const names = await readdir(dir).catch(() => [])
  const entries: { full: string; size: number; mtimeMs: number }[] = []
  let total = 0
  for (const name of names) {
    if (!name.endsWith('.blob')) {
      continue
    }
    const full = join(dir, name)
    const st = await lstat(full).catch(() => null)
    if (st && st.isFile() && !st.isSymbolicLink()) {
      total += st.size
      entries.push({ full, size: st.size, mtimeMs: st.mtimeMs })
    }
  }
  if (total <= BLOB_STORE_MAX_TOTAL_BYTES) {
    return
  }
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
  for (const item of entries) {
    if (total <= Math.floor(BLOB_STORE_MAX_TOTAL_BYTES * 0.8)) {
      break
    }
    await unlink(item.full).catch(() => undefined)
    total -= item.size
  }
}

async function writeContentAddressedBlob(sha256: string, bytes: Buffer): Promise<string> {
  const dir = rollbackBlobsDir()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const dest = join(dir, `${sha256}.blob`)
  const existing = await readRegularFileBytesSafe(dest, BLOB_SNAPSHOT_MAX_BYTES).catch(() => null)
  if (existing && existing.kind === 'ok' && existing.sha256 === sha256) {
    return sha256
  }
  if (existing !== null) {
    await unlink(windowsFsPath(dest)).catch(() => undefined)
  }
  await writeExclusiveSecureFile(dest, bytes)
  void enforceBlobStoreQuota(dir).catch(() => undefined)
  return sha256
}

async function readContentAddressedBlob(blobId: string, expectedSha256: string): Promise<Buffer> {
  if (!BLOB_ID_PATTERN.test(blobId) || blobId !== expectedSha256) {
    throw new InvalidArgumentError('Invalid or mismatched rollback snapshot blob identifier.')
  }
  const dest = join(rollbackBlobsDir(), `${blobId}.blob`)
  const read = await readRegularFileBytesSafe(dest, BLOB_SNAPSHOT_MAX_BYTES).catch(() => null)
  if (!read || read.kind !== 'ok') {
    throw new InvalidArgumentError('Rollback snapshot blob is missing or unreadable on disk.')
  }
  if (read.sha256 !== expectedSha256) {
    throw new InvalidArgumentError('Rollback snapshot blob failed SHA-256 integrity verification.')
  }
  return read.bytes
}

/** Captures a bounded, verifiable pre-mutation file snapshot before write/edit/delete. */
export async function capturePreMutationFileSnapshot(input: {
  absPath: string
  displayPath: string
  zoneKind: PelagoExecFileBeforeSnapshot['zoneKind']
  worktreeId?: string | null
  isMainWorktree?: boolean
  /** When true, computes SHA-256 & byteLength only without persisting a rollback blob to disk. */
  readOnlyHashOnly?: boolean
}): Promise<PelagoExecFileBeforeSnapshot> {
  const canonicalPath = await canonicalAcrossWsl(input.absPath).catch(() =>
    resolve(windowsFsPath(input.absPath))
  )
  const normWorktreeId = input.zoneKind === 'worktree' ? normalizeWorktreeId(input.worktreeId) : null
  const read = await readRegularFileBytesSafe(canonicalPath, BLOB_SNAPSHOT_MAX_BYTES)
  if (input.isMainWorktree === true) {
    return {
      kind: 'exec_file_before',
      existed: read.kind !== 'missing',
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: read.kind === 'ok' ? read.sha256 : null,
      byteLength:
        read.kind === 'ok' ? read.bytes.byteLength : read.kind === 'oversized' ? read.byteLength : 0,
      irreversible: true,
      snapshotOmittedReason: 'main_worktree'
    }
  }
  if (read.kind === 'missing') {
    return {
      kind: 'exec_file_before',
      existed: false,
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: null,
      byteLength: 0
    }
  }
  if (read.kind === 'oversized') {
    return {
      kind: 'exec_file_before',
      existed: true,
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: null,
      byteLength: read.byteLength,
      irreversible: true,
      snapshotOmittedReason: 'exceeds_max_bytes'
    }
  }
  // Store all pre-mutation bytes in mode-0600 server-side blobs (never inline raw file contents into SQLite/RPC).
  const blobId = input.readOnlyHashOnly
    ? undefined
    : await writeContentAddressedBlob(read.sha256, read.bytes)
  return {
    kind: 'exec_file_before',
    existed: true,
    path: canonicalPath,
    displayPath: input.displayPath,
    zoneKind: input.zoneKind,
    ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
    sha256: read.sha256,
    byteLength: read.bytes.byteLength,
    ...(blobId ? { blobId } : {})
  }
}

/** Captures post-mutation file hash & metadata for conflict detection on rollback. */
export async function capturePostMutationFileState(input: {
  absPath: string
  displayPath: string
  zoneKind: PelagoExecFileAfterSnapshot['zoneKind']
  worktreeId?: string | null
  op: PelagoExecFileAfterSnapshot['op']
  diffPreview?: string
}): Promise<PelagoExecFileAfterSnapshot> {
  const canonicalPath = await canonicalAcrossWsl(input.absPath).catch(() =>
    resolve(windowsFsPath(input.absPath))
  )
  const normWorktreeId = input.zoneKind === 'worktree' ? normalizeWorktreeId(input.worktreeId) : null
  if (input.op === 'delete') {
    return {
      kind: 'exec_file_after',
      op: 'delete',
      existed: false,
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: null,
      byteLength: 0,
      ...(input.diffPreview ? { diffPreview: input.diffPreview.slice(0, 2000) } : {})
    }
  }
  const read = await readRegularFileBytesSafe(canonicalPath, BLOB_SNAPSHOT_MAX_BYTES * 2).catch(
    () => ({ kind: 'missing' as const })
  )
  return {
    kind: 'exec_file_after',
    op: input.op,
    existed: read.kind !== 'missing',
    path: canonicalPath,
    displayPath: input.displayPath,
    zoneKind: input.zoneKind,
    ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
    sha256: read.kind === 'ok' ? read.sha256 : null,
    byteLength:
      read.kind === 'ok' ? read.bytes.byteLength : read.kind === 'oversized' ? read.byteLength : 0,
    ...(input.diffPreview ? { diffPreview: input.diffPreview.slice(0, 2000) } : {})
  }
}

async function collectAuthorizedRollbackRoots(
  runtime: OrcaRuntimeService,
  before: PelagoExecFileBeforeSnapshot,
  actorBotId?: string | null
): Promise<string[]> {
  const roots: string[] = []
  const addReal = async (candidate: string | null | undefined) => {
    if (!candidate) {
      return
    }
    const real = await realpath(windowsFsPath(candidate)).catch(() =>
      resolve(windowsFsPath(candidate))
    )
    roots.push(real)
  }
  if (before.zoneKind === 'worktree') {
    const wtId = normalizeWorktreeId(before.worktreeId)
    if (!wtId) {
      throw new InvalidArgumentError('Worktree file rollback requires a recorded managed worktreeId.')
    }
    const wt = await runtime.showManagedWorktree(`id:${wtId}`).catch(() => null)
    if (!wt || wt.isArchived) {
      throw new InvalidArgumentError('Target worktree is no longer active; cannot safely roll back file.')
    }
    if (wt.isMainWorktree) {
      throw new InvalidArgumentError('Refusing automatic file rollback inside a main worktree.')
    }
    await addReal(wt.path)
    return roots
  }
  if (before.zoneKind === 'company_exports') {
    await addReal(pelagoCompanyExportsDir())
    return roots
  }
  if (before.zoneKind === 'shared_deliverable') {
    await addReal(pelagoCompanyDeliverablesDir())
    const depts = await runtime.pelagoOrg.listDepartments().catch(() => [])
    for (const dept of depts) {
      const dir = pelagoDepartmentDeliverablesDir(dept.deptId)
      if (dir) {
        await addReal(dir)
      }
    }
    const orch = runtime.getExistingOrchestrationDb?.()
    const groups = orch ? new BotGroupStore(orch).list() : []
    const rootDirReal = await realpath(windowsFsPath(botsRootFolder())).catch(() =>
      resolve(windowsFsPath(botsRootFolder()))
    )
    for (const group of groups) {
      if (group.folder) {
        const candidate = isAbsolute(group.folder)
          ? group.folder
          : join(rootDirReal, group.folder)
        const candReal = await realpath(windowsFsPath(candidate)).catch(() => null)
        if (candReal && isDescendantOrEqual(candReal, rootDirReal) && candReal !== rootDirReal) {
          roots.push(candReal)
        }
      }
    }
    return roots
  }
  if (before.zoneKind === 'bot_workspace') {
    if (!actorBotId || !runtime.bots.enabled()) {
      return roots
    }
    const actorBot = runtime.bots.list().find((entry) => entry.id === actorBotId)
    if (actorBot) {
      // `botHomeFolder(bot)` already returns an absolute path under `botsRootFolder()`.
      await addReal(botHomeFolder(actorBot))
    }
    return roots
  }
  return roots
}

/** Conflict-checked, path-sandboxed real file rollback from captured `beforeJson` / `afterJson` snapshots. */
export async function restoreFileFromAuditSnapshot(
  runtime: OrcaRuntimeService,
  rawBefore: Record<string, unknown>,
  rawAfter: Record<string, unknown>,
  actorBotId?: string | null
): Promise<PelagoRollbackDetail> {
  if (rawBefore.kind !== 'exec_file_before' || typeof rawBefore.path !== 'string') {
    throw new InvalidArgumentError('Audit entry is missing a valid pre-mutation file snapshot.')
  }
  const before = rawBefore as unknown as PelagoExecFileBeforeSnapshot
  if (before.irreversible === true) {
    throw new InvalidArgumentError(
      before.snapshotOmittedReason === 'main_worktree'
        ? 'Changes inside a main worktree cannot be automatically rolled back.'
        : 'This file change exceeded the rollback snapshot size limit and cannot be automatically rolled back.'
    )
  }
  if (rawAfter.kind !== 'exec_file_after') {
    throw new InvalidArgumentError('Audit entry is missing post-mutation metadata for conflict verification.')
  }
  const after = rawAfter as unknown as PelagoExecFileAfterSnapshot

  const targetAbs = await canonicalAcrossWsl(before.path).catch(() =>
    resolve(windowsFsPath(before.path))
  )
  const authorizedRoots = await collectAuthorizedRollbackRoots(runtime, before, actorBotId)
  const containingRoot = authorizedRoots.find((root) => isDescendantOrEqual(targetAbs, root))
  if (!containingRoot || targetAbs === containingRoot) {
    throw new InvalidArgumentError(
      'Target file is no longer inside an authorized Pelago delivery folder or isolated worktree.'
    )
  }
  const relPosix = relative(containingRoot, targetAbs).replaceAll('\\', '/')
  assertSafeRelativeSegments(containingRoot, targetAbs)
  await assertWindowsUsableNewPath(targetAbs)
  if (
    !relPosix ||
    relPosix.startsWith('..') ||
    hasProtectedWritableExternalPath(relPosix) ||
    hasSensitiveExternalRelativePath(relPosix)
  ) {
    throw new InvalidArgumentError(`Refusing rollback on protected or sensitive path "${relPosix}".`)
  }
  await assertNoSymlinkBetween(containingRoot, targetAbs)

  // Fail-closed conflict protection: verify file state still matches the audited post-mutation hash.
  const live = await readRegularFileBytesSafe(targetAbs, BLOB_SNAPSHOT_MAX_BYTES * 2)
  if (after.op === 'delete') {
    if (live.kind !== 'missing') {
      throw new InvalidArgumentError(
        `Cannot roll back delete of "${before.displayPath}": a new file now exists at that path.`
      )
    }
  } else {
    if (typeof after.sha256 !== 'string' || !after.sha256) {
      throw new InvalidArgumentError(
        `Cannot safely roll back "${before.displayPath}": missing post-write integrity hash.`
      )
    }
    if (live.kind !== 'ok' || live.sha256 !== after.sha256) {
      throw new InvalidArgumentError(
        `Cannot roll back "${before.displayPath}": file was modified externally after this audited write.`
      )
    }
  }

  if (!before.existed) {
    if (live.kind !== 'missing') {
      await verifyDirectTargetBeforeMutate(containingRoot, targetAbs)
      await unlink(windowsFsPath(targetAbs))
    }
    return {
      kind: 'file_removed',
      path: before.displayPath,
      summary: `Removed newly created file ${before.displayPath}`
    }
  }

  let payload: Buffer
  if (typeof before.blobId === 'string' && typeof before.sha256 === 'string') {
    payload = await readContentAddressedBlob(before.blobId, before.sha256)
  } else if (typeof before.inlineText === 'string') {
    // Legacy compatibility if an older audit entry stored inlineText.
    payload = Buffer.from(before.inlineText, 'utf8')
    if (before.sha256 && sha256Hex(payload) !== before.sha256) {
      throw new InvalidArgumentError('Inline rollback snapshot failed SHA-256 integrity check.')
    }
  } else {
    throw new InvalidArgumentError('Audit snapshot is missing its rollback blob.')
  }

  const realParent = await ensureSandboxedParentDir(containingRoot, targetAbs)
  const finalTarget = join(realParent, basename(targetAbs))
  await verifyDirectTargetBeforeMutate(containingRoot, finalTarget)
  await writeExclusiveSecureFile(finalTarget, payload)
  return {
    kind: 'file_restored',
    path: before.displayPath,
    summary: `Restored previous version of ${before.displayPath}`
  }
}
