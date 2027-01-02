// Rollback conflict inspection (bounded scrubbed diff) and target path validation.
import { relative, resolve } from 'node:path'
import { atCurrentPlace } from './pelago-employee-file-undo-types'
import type {
  PelagoAuditRollbackPreview,
  PelagoExecFileAfterSnapshot,
  PelagoExecFileBeforeSnapshot
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableNewPath } from '../../filesystem/windows-entry-name'
import {
  buildBoundedDirectDiff,
  decodeDirectTextBuffer
} from '../../pelago-direct/pelago-direct-file-io'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  assertSafeRelativeSegments,
  canonicalAcrossWsl
} from '../../pelago-direct/pelago-direct-path-primitives'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-sandbox'
import { isOrdinaryDatabaseFile } from '../../pelago-direct/pelago-direct-database-names'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { hasProtectedWritableExternalPath } from '../../pelago-direct/pelago-direct-writable-allowlist'
import { isForbiddenOwnerNamedWritePath } from '../owner-named-places/owner-named-write-policy'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  BLOB_SNAPSHOT_MAX_BYTES,
  readContentAddressedBlob,
  readRegularFileBytesSafe,
  sha256Hex
} from './pelago-exec-snapshot-blobs'
import { collectAuthorizedRollbackRoots } from './pelago-exec-snapshot-roots'

const MAX_CONFLICT_DIFF_PREVIEW_CHARS = 16_000

export type ValidatedRollbackFileContext = {
  before: PelagoExecFileBeforeSnapshot
  after: PelagoExecFileAfterSnapshot
  containingRoot: string
  targetAbs: string
  relPosix: string
}

function sameResolvedPath(a: string, b: string): boolean {
  const normA = resolve(windowsFsPath(a))
  const normB = resolve(windowsFsPath(b))
  return process.platform === 'win32' ? normA.toLowerCase() === normB.toLowerCase() : normA === normB
}

const IRREVERSIBLE_ROLLBACK_MESSAGES: Readonly<Record<string, string>> = {
  main_worktree: 'Changes inside a main worktree cannot be automatically rolled back.',
  outside_workspace:
    'Changes outside an authorized employee folder cannot be automatically rolled back.',
  not_seen_before:
    'Earlier file content was not captured before this change, so it cannot be automatically rolled back.',
  diff_mismatch:
    'The engine diff did not match the file on disk, so it cannot be automatically rolled back.',
  not_text: 'Non-text file changed without asking cannot be automatically rolled back.',
  blob_write_failed:
    'Rollback snapshot could not be stored safely, so this change cannot be automatically rolled back.'
}

/** Validates authorized rollback root, path containment, sensitive filters, and symlink safety BEFORE canonicalizing. */
export async function validateFileRollbackContext(
  runtime: OrcaRuntimeService,
  rawBefore: Record<string, unknown>,
  rawAfter: Record<string, unknown>,
  actorBotId?: string | null
): Promise<ValidatedRollbackFileContext> {
  if (rawBefore.kind !== 'exec_file_before' || typeof rawBefore.path !== 'string') {
    throw new InvalidArgumentError('Audit entry is missing a valid pre-mutation file snapshot.')
  }
  const before = atCurrentPlace(rawBefore) as unknown as PelagoExecFileBeforeSnapshot
  if (before.irreversible === true) {
    const reason = before.snapshotOmittedReason
    throw new InvalidArgumentError(
      (reason && IRREVERSIBLE_ROLLBACK_MESSAGES[reason]) ||
        'This file change exceeded the rollback snapshot size limit and cannot be automatically rolled back.'
    )
  }
  if (rawAfter.kind !== 'exec_file_after') {
    throw new InvalidArgumentError(
      'Audit entry is missing post-mutation metadata for conflict verification.'
    )
  }
  const after = atCurrentPlace(rawAfter) as unknown as PelagoExecFileAfterSnapshot

  const rawTarget = resolve(windowsFsPath(before.path))
  const authorizedRoots = await collectAuthorizedRollbackRoots(runtime, before, actorBotId)
  const containingRoot = authorizedRoots.find((root) => isDescendantOrEqual(rawTarget, root))
  if (!containingRoot || sameResolvedPath(rawTarget, containingRoot)) {
    throw new InvalidArgumentError(
      'Target file is no longer inside an authorized Pelago delivery folder or isolated worktree.'
    )
  }
  const relPosix = relative(containingRoot, rawTarget).replaceAll('\\', '/')
  assertSafeRelativeSegments(containingRoot, rawTarget)
  await assertWindowsUsableNewPath(rawTarget)
  if (
    !relPosix ||
    relPosix.startsWith('..') ||
    hasProtectedWritableExternalPath(relPosix) ||
    (hasSensitiveExternalRelativePath(relPosix) &&
      !(/^(?:bot_workspace|shared_deliverable)$/.test(before.zoneKind) && isOrdinaryDatabaseFile(relPosix)))
  ) {
    throw new InvalidArgumentError(`Refusing rollback on protected or sensitive path "${relPosix}".`)
  }
  // Lstat EVERY component (including the leaf) BEFORE calling realpath so symlinks inside the same root are blocked.
  await assertNoSymlinkBetween(containingRoot, rawTarget)
  const targetAbs = await canonicalAcrossWsl(rawTarget).catch(() => rawTarget)
  if (!isDescendantOrEqual(targetAbs, containingRoot) || !sameResolvedPath(targetAbs, rawTarget)) {
    throw new InvalidArgumentError(
      'Target file resolved through a symbolic link or outside its authorized rollback root.'
    )
  }
  if (
    before.zoneKind === 'owner_named_place' &&
    (isForbiddenOwnerNamedWritePath(rawTarget) || isForbiddenOwnerNamedWritePath(targetAbs))
  ) {
    throw new InvalidArgumentError(`Refusing rollback on protected path "${before.displayPath}".`)
  }
  return { before, after, containingRoot, targetAbs, relPosix }
}

export async function loadRollbackTargetBytes(
  before: PelagoExecFileBeforeSnapshot
): Promise<Buffer | null> {
  if (!before.existed) {
    return null
  }
  if (typeof before.blobId === 'string' && typeof before.sha256 === 'string') {
    return readContentAddressedBlob(before.blobId, before.sha256)
  }
  if (typeof before.inlineText === 'string') {
    const payload = Buffer.from(before.inlineText, 'utf8')
    if (before.sha256 && sha256Hex(payload) !== before.sha256) {
      throw new InvalidArgumentError('Inline rollback snapshot failed SHA-256 integrity check.')
    }
    return payload
  }
  throw new InvalidArgumentError('Audit snapshot is missing its rollback blob.')
}

/** Inspects whether a file audit rollback is clean or conflicted, returning a scrubbed bounded diff for conflict recovery. */
export async function previewFileAuditRollback(
  runtime: OrcaRuntimeService,
  auditId: string,
  rawBefore: Record<string, unknown>,
  rawAfter: Record<string, unknown>,
  actorBotId?: string | null
): Promise<PelagoAuditRollbackPreview> {
  const unavailable = (reason: string, before?: Partial<PelagoExecFileBeforeSnapshot>): PelagoAuditRollbackPreview => ({
    auditId,
    status: 'unavailable',
    relativePath: before?.displayPath ?? (typeof rawBefore.displayPath === 'string' ? rawBefore.displayPath : ''),
    targetOp: (before?.existed ?? rawBefore.existed) === false ? 'delete' : 'restore',
    liveExists: false,
    liveSha256: null,
    liveByteLength: 0,
    targetExists: (before?.existed ?? rawBefore.existed) === true,
    targetSha256: before?.sha256 ?? (typeof rawBefore.sha256 === 'string' ? rawBefore.sha256 : null),
    targetByteLength: before?.byteLength ?? (typeof rawBefore.byteLength === 'number' ? rawBefore.byteLength : 0),
    unavailableReason: reason
  })

  let ctx: ValidatedRollbackFileContext
  try {
    ctx = await validateFileRollbackContext(runtime, rawBefore, rawAfter, actorBotId)
  } catch (err) {
    return unavailable(err instanceof Error ? err.message : String(err))
  }

  const { before, after, targetAbs } = ctx
  if (after.op !== 'delete' && (typeof after.sha256 !== 'string' || !after.sha256)) {
    return unavailable(`Cannot safely roll back "${before.displayPath}": missing post-write integrity hash.`, before)
  }

  let targetBytes: Buffer | null = null
  try {
    targetBytes = await loadRollbackTargetBytes(before)
  } catch (err) {
    return unavailable(err instanceof Error ? err.message : String(err), before)
  }

  // Enforce unified 2 MiB limit so backup + reversible audit blob snapshot are always guaranteed.
  const live = await readRegularFileBytesSafe(targetAbs, BLOB_SNAPSHOT_MAX_BYTES)
  const targetOp = before.existed ? 'restore' : 'delete'
  const liveExists = live.kind !== 'missing'
  const liveSha256 = live.kind === 'ok' ? live.sha256 : null
  const liveByteLength = live.kind === 'ok' ? live.bytes.byteLength : 0
  const targetByteLength = targetBytes ? targetBytes.byteLength : 0

  let conflictKind: PelagoAuditRollbackPreview['conflictKind']
  if (after.op === 'delete') {
    if (live.kind === 'oversized') { conflictKind = 'oversized' }
    else if (live.kind !== 'missing') { conflictKind = 'recreated' }
  } else if (live.kind === 'missing') {
    conflictKind = 'missing_on_disk'
  } else if (live.kind === 'oversized') {
    conflictKind = 'oversized'
  } else if (live.sha256 !== after.sha256) {
    conflictKind = 'modified'
  }

  if (!conflictKind) {
    return {
      auditId,
      status: 'clean',
      relativePath: before.displayPath,
      targetOp,
      liveExists,
      liveSha256,
      liveByteLength,
      targetExists: before.existed,
      targetSha256: before.sha256 ?? null,
      targetByteLength
    }
  }

  let diffText: string | null = null
  let diffTruncated = false
  let isBinary = false
  if (live.kind === 'oversized') {
    diffTruncated = true
  } else {
    let liveText = ''
    let targetText = ''
    try {
      liveText = live.kind === 'ok' ? decodeDirectTextBuffer(live.bytes, targetAbs, before.displayPath) : ''
      targetText = targetBytes ? decodeDirectTextBuffer(targetBytes, targetAbs, before.displayPath) : ''
    } catch {
      isBinary = true
    }
    if (!isBinary) {
      const rawDiff = buildBoundedDirectDiff(before.displayPath, `a/${before.displayPath}`, liveText, targetText)
      if (!rawDiff) {
        diffTruncated = true
      } else {
        const secrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
        const scrubbed = scrubDirectToolText(rawDiff.patch, secrets)
        if (scrubbed.length > MAX_CONFLICT_DIFF_PREVIEW_CHARS) {
          diffText = scrubbed.slice(0, MAX_CONFLICT_DIFF_PREVIEW_CHARS)
          diffTruncated = true
        } else {
          diffText = scrubbed
        }
      }
    }
  }

  return {
    auditId,
    status: 'conflict',
    conflictKind,
    relativePath: before.displayPath,
    targetOp,
    liveExists,
    liveSha256,
    liveByteLength,
    targetExists: before.existed,
    targetSha256: before.sha256 ?? null,
    targetByteLength,
    diffText,
    ...(diffTruncated ? { diffTruncated: true } : {}),
    ...(isBinary ? { isBinary: true } : {})
  }
}
