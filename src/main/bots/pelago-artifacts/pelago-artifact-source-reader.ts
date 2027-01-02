// Async confined source-file reader for Pelago Verified Artifacts (zero sync fs, UNC/ADS/symlink/TOCTOU safe).
import { basename, isAbsolute, relative, resolve } from 'node:path'
import { toCurrentPelagoPath } from '../../data-places/data-places-in-force'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  INLINE_TEXT_SOURCE_LABEL,
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { assertWindowsUsableEntryName } from '../../filesystem/windows-entry-name'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { isSensitiveWorkspaceSecretPath } from '../../pelago-direct/pelago-direct-tool-registry'
import { readGroundedDocumentFile } from '../../pelago-grounding/pelago-document-source-parser'
import type { PdfVisionOcrContext } from '../../pelago-grounding/pelago-pdf-vision-ocr'
import type { GroundingSourceInput } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  realpathAcrossWslDriveMount,
  windowsFsPath
} from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { resolveActivePelagoGroupContext } from '../pelago-org/pelago-group-context-registry'
import { findRegisteredWorkspaceForPath } from '../pelago-registered-workspaces'
import { isInsideRealRoot } from '../pelago-pipelines/pelago-pipeline-folder-diff'
import { pelagoPipelineSnapshotsRootReal } from '../pelago-pipelines/pelago-pipeline-folder-snapshot'
import {
  assertNotInOtherBotHome,
  findMostSpecificArtifactRoot,
  isInsideArtifactRoot,
  resolveArtifactAllowedRoots
} from './pelago-artifact-source-roots'

const CONTROL_CHAR_RE = /\p{Cc}/u
const UNC_OR_DEVICE_RE = /^[\\/]{2}/
const WIN_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/
const WINDOWS_RESERVED_DEVICE_RE =
  /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00B9\u00B2\u00B3]|lpt[0-9\u00B9\u00B2\u00B3]) *(?:[.:]|$)/i

export function assertSafeSourceFilePath(rawPath: string): void {
  if (!rawPath || rawPath.trim().length === 0) {
    throw new Error('File path must be non-empty.')
  }
  if (rawPath !== rawPath.trim()) {
    throw new Error('File path cannot have leading or trailing whitespace.')
  }
  if (rawPath.includes('\0') || CONTROL_CHAR_RE.test(rawPath)) {
    throw new Error('File path contains a NUL or control character.')
  }
  // Reject UNC/SMB (`\\host\share`, `//host/share`) and Windows device/verbatim paths (`\\.\`, `\\?\`) before any fs call.
  if (UNC_OR_DEVICE_RE.test(rawPath)) {
    throw new Error('UNC, SMB, or Windows device paths are not allowed.')
  }
  if (process.platform === 'win32' && WIN_DRIVE_RELATIVE_RE.test(rawPath)) {
    throw new Error('Drive-relative Windows paths are not allowed.')
  }
  const normalized = rawPath.replace(/\\/g, '/')
  const segments = normalized.split('/').filter(Boolean)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!
    const isDrivePrefix = i === 0 && /^[A-Za-z]:$/.test(seg)
    if (seg.includes(':') && !isDrivePrefix) {
      throw new Error('Alternate data stream syntax is not allowed in file paths.')
    }
    if (!isDrivePrefix && seg !== '.' && seg !== '..') {
      if (WINDOWS_RESERVED_DEVICE_RE.test(seg)) {
        throw new Error(`'${seg}' is a reserved device name and can't be used in file paths.`)
      }
      assertWindowsUsableEntryName(seg)
    }
  }
}

/**
 * Resolves either inline text or a confined local file into a `GroundingSourceInput`.
 * Agent callers are confined to their bot home, shared brain, active worktree, or registered non-bot workspaces.
 */
export async function resolveArtifactSourceInput(args: {
  runtime: OrcaRuntimeService
  filePath?: string
  text?: string
  sourceLabel?: string
  worktreeId?: string
  workspaceRootOverride?: string
  isAgentCaller: boolean
  callerBotId?: string | null
  callerSessionId?: string | null
  actsForOwner?: boolean
  callerBotFolder: string | null
  includeSharedBrain?: boolean
  visionOcr?: PdfVisionOcrContext
}): Promise<GroundingSourceInput> {
  const {
    runtime,
    filePath,
    text,
    sourceLabel,
    worktreeId,
    isAgentCaller,
    callerBotId,
    callerSessionId,
    actsForOwner,
    callerBotFolder,
    includeSharedBrain = true
  } = args
  const normalizedFilePath = filePath?.trim() ? toCurrentPelagoPath(filePath) : undefined
  const normalizedText = text?.trim() ? text : undefined
  if (normalizedFilePath && normalizedText) {
    throw new Error('Pass either `filePath` or `text`, not both.')
  }
  if (!normalizedFilePath && !normalizedText) {
    throw new Error('Either `filePath` or `text` is required.')
  }

  if (normalizedText !== undefined) {
    const byteLength = Buffer.byteLength(normalizedText, 'utf8')
    if (byteLength > PELAGO_ARTIFACT_MAX_SOURCE_BYTES) {
      throw new Error(
        `Source text exceeds ${PELAGO_ARTIFACT_MAX_SOURCE_BYTES} bytes (${byteLength} bytes).`
      )
    }
    return {
      kind: 'inline_text',
      label: sourceLabel?.trim() || INLINE_TEXT_SOURCE_LABEL,
      text: normalizedText,
      ...(worktreeId ? { worktreeId } : {})
    }
  }

  const requestedPath = normalizedFilePath!
  assertSafeSourceFilePath(requestedPath)

  const { worktreeRoot, botOwnRoot, allowedRoots, registeredWorkspaces } =
    await resolveArtifactAllowedRoots({
      runtime,
      worktreeId,
      isAgentCaller,
      callerBotId,
      callerSessionId,
      actsForOwner,
      botFolder: callerBotFolder,
      includeSharedBrain
    })
  let snapshotOverrideRoot: string | null = null
  if (args.workspaceRootOverride?.trim()) {
    const snapRootReal = await pelagoPipelineSnapshotsRootReal()
    const candReal = resolve(await realpathAcrossWslDriveMount(windowsFsPath(args.workspaceRootOverride)))
    if (isInsideRealRoot(snapRootReal, candReal)) {
      snapshotOverrideRoot = candReal
      allowedRoots.unshift(candReal)
    }
  }
  const primaryRoot = snapshotOverrideRoot ?? worktreeRoot ?? allowedRoots[0] ?? null
  let resolvedCandidate: string
  if (isAbsolute(requestedPath)) {
    resolvedCandidate = resolve(windowsFsPath(requestedPath))
  } else {
    if (!primaryRoot) {
      throw new Error(
        'Relative `filePath` requires a valid `worktreeId` or active bot workspace root.'
      )
    }
    resolvedCandidate = resolve(primaryRoot, requestedPath)
  }

  // Enforce lexical containment BEFORE any filesystem stat/realpath call to prevent existence oracle / SMB probing.
  const lexicalRoot = findMostSpecificArtifactRoot(allowedRoots, resolvedCandidate)
  if (isAgentCaller && !lexicalRoot) {
    throw new Error(
      'Agent file reads are confined to the active workspace, bot home, or shared memory.'
    )
  }
  if (isAgentCaller && lexicalRoot) {
    await assertNoSymlinkBetween(lexicalRoot, resolvedCandidate)
  }

  let realCandidate: string
  try {
    realCandidate = resolve(await realpathAcrossWslDriveMount(windowsFsPath(resolvedCandidate)))
  } catch (err: unknown) {
    const code =
      err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
        ? err.code
        : null
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new Error(
        `Source file not found or inaccessible: "${requestedPath}". Please check the file path.`
      )
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw new Error(`Permission denied reading source file: "${requestedPath}".`)
    }
    throw err
  }
  const matchedRoot = findMostSpecificArtifactRoot(allowedRoots, realCandidate)
  if (isAgentCaller && !matchedRoot) {
    throw new Error(
      'Agent file reads are confined to the active workspace, bot home, or shared memory.'
    )
  }
  if (isAgentCaller) {
    await assertNotInOtherBotHome(runtime, callerBotId, realCandidate, callerSessionId)
  }

  const workspacePath = matchedRoot
    ? relative(matchedRoot, realCandidate).replace(/\\/g, '/')
    : undefined
  const matchedRegistered = matchedRoot
    ? findRegisteredWorkspaceForPath(registeredWorkspaces, matchedRoot)
    : null
  if (
    isAgentCaller &&
    workspacePath &&
    (isSensitiveWorkspaceSecretPath(workspacePath) ||
      (matchedRoot !== botOwnRoot && hasSensitiveExternalRelativePath(workspacePath)))
  ) {
    throw new Error(
      matchedRoot === botOwnRoot
        ? `Refusing to read sensitive credential file "${workspacePath}" from bot workspace.`
        : `Refusing to read sensitive file "${workspacePath}" from external workspace.`
    )
  }
  let effectiveWorktreeId =
    matchedRegistered && (!worktreeId || !worktreeRoot || matchedRoot !== worktreeRoot)
      ? matchedRegistered.worktreeId
      : worktreeId
  if (callerSessionId && (!effectiveWorktreeId || !matchedRegistered)) {
    const groupCtx = await resolveActivePelagoGroupContext(callerSessionId).catch(() => null)
    if (groupCtx?.folderPath && groupCtx.folderWorkspaceId) {
      const realGroupRoot = await realpathAcrossWslDriveMount(
        windowsFsPath(resolve(groupCtx.folderPath))
      )
        .then(resolve)
        .catch(() => null)
      if (realGroupRoot && isInsideArtifactRoot(realGroupRoot, realCandidate)) {
        effectiveWorktreeId = folderWorkspaceKey(groupCtx.folderWorkspaceId)
      }
    }
  }
  const displayLabel = sourceLabel?.trim() || workspacePath || basename(realCandidate)
  const parsedDoc = await readGroundedDocumentFile(
    realCandidate,
    displayLabel,
    PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
    undefined,
    args.visionOcr ? { visionOcr: args.visionOcr } : undefined
  )

  return {
    kind: 'file',
    label: displayLabel,
    text: parsedDoc.text,
    ...(parsedDoc.mediaType ? { mediaType: parsedDoc.mediaType } : {}),
    ...(parsedDoc.pageCount !== undefined ? { pageCount: parsedDoc.pageCount } : {}),
    ...(parsedDoc.rawFileSha256 ? { rawFileSha256: parsedDoc.rawFileSha256 } : {}),
    ...(parsedDoc.extractionMethod ? { extractionMethod: parsedDoc.extractionMethod } : {}),
    ...(parsedDoc.ocrModel ? { ocrModel: parsedDoc.ocrModel } : {}),
    ...(parsedDoc.ocrPages?.length ? { ocrPages: parsedDoc.ocrPages } : {}),
    ...(parsedDoc.pageLineRanges ? { pageLineRanges: parsedDoc.pageLineRanges } : {}),
    ...(workspacePath ? { workspacePath } : {}),
    absolutePath: realCandidate,
    ...(effectiveWorktreeId ? { worktreeId: effectiveWorktreeId } : {})
  }
}
