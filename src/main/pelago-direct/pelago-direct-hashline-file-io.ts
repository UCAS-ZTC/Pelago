// Write-path-first, single-read, BOM-preserving local hashline edit helper (W1-05).
import { writeFileDurable } from '../filesystem/durable-file-write'
import { assertLocalWriteTargetIsRegularFile } from '../filesystem/local-file-io/local-regular-file-read'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  applyDirectHashlineEditsToText,
  buildBoundedDirectDiff,
  buildDirectTmpWritePath,
  hasUtf8Bom,
  MAX_DIRECT_WRITE_FILE_BYTES,
  preserveUtf8Bom,
  readDirectRegularTextFileWithBytes,
  verifyDirectTargetBeforeMutate,
  type DirectToolDiff
} from './pelago-direct-file-io'
import {
  assertWriteTargetNotLockedOrReadOnly,
  formatWriteLockOsError,
  FriendlyFileLockError
} from './pelago-direct-file-lock-check'
import type { HashlineReanchorNote } from './pelago-direct-hashline'
import { resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import type { DirectBridgeWriteOptions } from './workspace-bridge/direct-workspace-bridge'

export type DirectHashlineEditResult =
  | {
      appliedCount: number
      after: string
      reanchored: HashlineReanchorNote[]
      displayPath: string
      diff?: DirectToolDiff
    }
  | { errorText: string }

/**
 * Enforces `resolveSandboxedWritePath` (including `assertNotProtectedBotToolsPath` & symlink guards)
 * BEFORE reading any bytes, performs a single `O_NOFOLLOW` read, preserves UTF-8 BOM & mixed EOLs,
 * and writes atomically with unified diff computed from that single read.
 */
export async function editLocalHashlineFile(
  rootPath: string,
  rawPath: string,
  rawEdits: readonly unknown[],
  opts?: DirectBridgeWriteOptions
): Promise<DirectHashlineEditResult> {
  const writeOpts =
    opts?.writableAllowedDirs?.length || opts?.externalWriteScope
      ? {
          ...(opts?.writableAllowedDirs?.length ? { writableAllowedDirs: opts.writableAllowedDirs } : {}),
          ...(opts?.externalWriteScope ? { externalWriteScope: opts.externalWriteScope } : {})
        }
      : undefined
  const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
    rootPath,
    rawPath,
    writeOpts
  )
  const fsTarget = windowsFsPath(targetPath)
  await assertWriteTargetNotLockedOrReadOnly(fsTarget, displayPath)
  const { text: before, rawBytes } = await readDirectRegularTextFileWithBytes(fsTarget, displayPath)
  const hadBom = hasUtf8Bom(rawBytes)
  const applied = applyDirectHashlineEditsToText(displayPath, before, rawEdits)
  if (!applied.ok) {
    return { errorText: applied.errorText }
  }
  const finalContent = preserveUtf8Bom(applied.content, hadBom)
  if (Buffer.byteLength(finalContent, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
    throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
  }
  opts?.signal?.throwIfAborted()
  await assertLocalWriteTargetIsRegularFile(fsTarget)
  await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
  try {
    await writeFileDurable(buildDirectTmpWritePath(fsTarget), fsTarget, finalContent)
  } catch (error) {
    if (error instanceof FriendlyFileLockError) { throw error }
    const lockErr = await formatWriteLockOsError(error, fsTarget, displayPath)
    if (lockErr) { throw lockErr }
    throw error
  }
  const diff = buildBoundedDirectDiff(displayPath, `a/${displayPath}`, before, applied.content)
  return {
    appliedCount: applied.appliedCount,
    after: applied.content,
    reanchored: applied.reanchored,
    displayPath,
    ...(diff ? { diff } : {})
  }
}

/** Shared single-read, BOM-preserving hashline edit pipeline for remote Runtime & SSH bridges. */
export async function editRemoteHashlineFile(input: {
  displayPath: string
  rawEdits: readonly unknown[]
  read: () => Promise<{ text: string; rawBytes: Buffer }>
  write: (finalContent: string) => Promise<void>
  computeDiff: (displayPath: string, oldName: string, before: string, after: string) => DirectToolDiff | undefined
  signal?: AbortSignal
}): Promise<DirectHashlineEditResult> {
  const { text: before, rawBytes } = await input.read()
  const applied = applyDirectHashlineEditsToText(input.displayPath, before, input.rawEdits)
  if (!applied.ok) {
    return { errorText: applied.errorText }
  }
  const finalContent = preserveUtf8Bom(applied.content, hasUtf8Bom(rawBytes))
  if (Buffer.byteLength(finalContent, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
    throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
  }
  input.signal?.throwIfAborted()
  await input.write(finalContent)
  const diff = input.computeDiff(input.displayPath, `a/${input.displayPath}`, before, applied.content)
  return {
    appliedCount: applied.appliedCount,
    after: applied.content,
    reanchored: applied.reanchored,
    displayPath: input.displayPath,
    ...(diff ? { diff } : {})
  }
}
