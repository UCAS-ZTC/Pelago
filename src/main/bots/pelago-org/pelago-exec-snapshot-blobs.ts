// Mode-0600 content-addressed blob storage and safe regular-file IO for execution rollback snapshots.
import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { PelagoExecFileBeforeSnapshot } from '../../../shared/ztc-bots/pelago-governance-contract'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { canonicalAcrossWsl } from '../../pelago-direct/pelago-direct-path-primitives'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { isWholeCopy, noteWholeCopy, stampOfCopy } from './pelago-exec-snapshot-kept-copies'

/** As much as an Office file may have: a deck with a few photos is over 2 MB at once, and its owner wants undo too. */
export const BLOB_SNAPSHOT_MAX_BYTES = 100 * 1024 * 1024
/** The oldest go first when the store is full. */
const BLOB_STORE_MAX_TOTAL_BYTES = 1024 * 1024 * 1024
const BLOB_ID_PATTERN = /^[a-f0-9]{64}$/

export function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function rollbackBlobsDir(): string {
  const base = hasAppEnvironment()
    ? getProfileUserDataPath()
    : join(tmpdir(), 'pelago-rollback-test-userdata')
  return join(base, 'pelago-rollback-blobs')
}

export function normalizeSnapshotWorktreeId(raw: string | null | undefined): string | null {
  if (!raw?.trim()) {
    return null
  }
  const parsed = parseWorkspaceKey(raw.trim())
  if (parsed?.type === 'folder') {
    return null
  }
  return parsed?.type === 'worktree' ? parsed.worktreeId : raw.trim()
}

export async function readRegularFileBytesSafe(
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

export async function writeExclusiveSecureFile(destPath: string, bytes: Buffer): Promise<void> {
  const fsDest = windowsFsPath(destPath)
  const tmpPath = windowsFsPath(
    join(dirname(destPath), `.pelago-tmp-${randomUUID().slice(0, 12)}.tmp`)
  )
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
    // A command may have come to rely on it since the list was read.
    if ((await lstat(item.full).catch(() => null))?.mtimeMs !== item.mtimeMs) {
      continue
    }
    await unlink(item.full).catch(() => undefined)
    total -= item.size
  }
}

const quotaChecks = new Map<string, 'running' | 'again'>()

/** One look at a time: a command that saves hundreds of files must not read the whole store for each of them. */
async function keepBlobStoreInQuota(dir: string): Promise<void> {
  if (quotaChecks.has(dir)) {
    quotaChecks.set(dir, 'again')
    return
  }
  try {
    do {
      quotaChecks.set(dir, 'running')
      await enforceBlobStoreQuota(dir)
    } while (quotaChecks.get(dir) === 'again')
  } finally {
    quotaChecks.delete(dir)
  }
}

export async function writeContentAddressedBlob(sha256: string, bytes: Buffer): Promise<string> {
  const dir = rollbackBlobsDir()
  const dest = join(dir, `${sha256}.blob`)
  if (await isWholeCopy(dest)) {
    return sha256
  }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const stamp = await stampOfCopy(dest)
  const existing = await readRegularFileBytesSafe(dest, BLOB_SNAPSHOT_MAX_BYTES).catch(() => null)
  if (existing && existing.kind === 'ok' && existing.sha256 === sha256) {
    await noteWholeCopy(dest, stamp)
    return sha256
  }
  if (existing !== null) {
    await unlink(windowsFsPath(dest)).catch(() => undefined)
  }
  await writeExclusiveSecureFile(dest, bytes)
  await noteWholeCopy(dest, await stampOfCopy(dest))
  void keepBlobStoreInQuota(dir).catch(() => undefined)
  return sha256
}

export async function readContentAddressedBlob(
  blobId: string,
  expectedSha256: string
): Promise<Buffer> {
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

export type RecoveredPreFileState =
  | { kind: 'missing' }
  | { kind: 'bytes'; bytes: Buffer }
  | { kind: 'irreversible'; existed: boolean; byteLength: number; reason: string }

/** Persists a pre-mutation snapshot reconstructed after an unasked edit, preserving all rollback safety limits. */
export async function buildRecoveredPreMutationFileSnapshot(input: {
  absPath: string
  displayPath: string
  zoneKind: PelagoExecFileBeforeSnapshot['zoneKind']
  worktreeId?: string | null
  isMainWorktree?: boolean
  recovered: RecoveredPreFileState
}): Promise<PelagoExecFileBeforeSnapshot> {
  const canonicalPath = await canonicalAcrossWsl(input.absPath).catch(() =>
    resolve(windowsFsPath(input.absPath))
  )
  const normWorktreeId =
    input.zoneKind === 'worktree' ? normalizeSnapshotWorktreeId(input.worktreeId) : null
  const base = {
    kind: 'exec_file_before' as const,
    path: canonicalPath,
    displayPath: input.displayPath,
    zoneKind: input.zoneKind,
    ...(normWorktreeId ? { worktreeId: normWorktreeId } : {})
  }
  const { recovered } = input
  if (input.isMainWorktree === true) {
    const existed =
      recovered.kind === 'bytes'
        ? true
        : recovered.kind === 'irreversible'
          ? recovered.existed
          : false
    const byteLength =
      recovered.kind === 'bytes'
        ? recovered.bytes.byteLength
        : recovered.kind === 'irreversible'
          ? recovered.byteLength
          : 0
    return {
      ...base,
      existed,
      sha256:
        recovered.kind === 'bytes' && byteLength <= BLOB_SNAPSHOT_MAX_BYTES
          ? sha256Hex(recovered.bytes)
          : null,
      byteLength,
      irreversible: true,
      snapshotOmittedReason: 'main_worktree'
    }
  }
  if (recovered.kind === 'irreversible') {
    return {
      ...base,
      existed: recovered.existed,
      sha256: null,
      byteLength: recovered.byteLength,
      irreversible: true,
      snapshotOmittedReason: recovered.reason
    }
  }
  if (recovered.kind === 'missing') {
    return { ...base, existed: false, sha256: null, byteLength: 0 }
  }
  const byteLength = recovered.bytes.byteLength
  if (byteLength > BLOB_SNAPSHOT_MAX_BYTES) {
    return {
      ...base,
      existed: true,
      sha256: null,
      byteLength,
      irreversible: true,
      snapshotOmittedReason: 'exceeds_max_bytes'
    }
  }
  const sha256 = sha256Hex(recovered.bytes)
  const blobId = await writeContentAddressedBlob(sha256, recovered.bytes).catch(() => null)
  if (!blobId) {
    return {
      ...base,
      existed: true,
      sha256: null,
      byteLength,
      irreversible: true,
      snapshotOmittedReason: 'blob_write_failed'
    }
  }
  return { ...base, existed: true, sha256, byteLength, blobId }
}
