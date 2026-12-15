// Async confined source-file reader for Pelago Verified Artifacts (zero sync fs, UNC/ADS/symlink/TOCTOU safe).
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { ZTC_SHARED_FOLDER_NAME } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { assertWindowsUsableEntryName } from '../../filesystem/windows-entry-name'
import { readGroundedDocumentFile } from '../../pelago-grounding/pelago-document-source-parser'
import type { GroundingSourceInput } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  realpathAcrossWslDriveMount,
  windowsFsPath
} from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botHomeFolder, botsRootFolder } from '../bot-home'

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

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCand = process.platform === 'win32' ? candidateReal.toLowerCase() : candidateReal
  if (normCand === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normCand.startsWith(prefix)
}

async function resolveWorktreeRootPath(
  runtime: OrcaRuntimeService,
  worktreeId: string | null | undefined,
  isAgentCaller: boolean,
  callerBotId: string | null | undefined
): Promise<string | null> {
  if (!worktreeId) {
    return null
  }
  const parsed = parseWorkspaceKey(worktreeId)
  if (parsed?.type === 'folder') {
    if (isAgentCaller) {
      const bots = runtime.bots?.list?.() ?? []
      const otherBotHome = bots.some(
        (b) => b.folderWorkspaceId === parsed.folderWorkspaceId && b.id !== callerBotId
      )
      if (otherBotHome) {
        throw new Error('Agents cannot read files from another bot home folder workspace.')
      }
    }
    const folders = runtime.listFolderWorkspaces?.() ?? []
    const folder = folders.find((entry) => entry.id === parsed.folderWorkspaceId)
    return folder?.folderPath ?? null
  }

  const targetWorktreeId = parsed?.type === 'worktree' ? parsed.worktreeId : worktreeId
  try {
    const { worktrees } = await runtime.listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
    const hit = worktrees.find((wt) => wt.id === targetWorktreeId || wt.id === worktreeId)
    if (hit?.path) {
      return hit.path
    }
  } catch {
    // Worktree catalog unavailable; fall through.
  }
  return null
}

async function resolveAllowedRoots(args: {
  runtime: OrcaRuntimeService
  worktreeId: string | null | undefined
  isAgentCaller: boolean
  callerBotId: string | null | undefined
  botFolder: string | null
  includeSharedBrain?: boolean
}): Promise<{ worktreeRoot: string | null; allowedRoots: string[] }> {
  const {
    runtime,
    worktreeId,
    isAgentCaller,
    callerBotId,
    botFolder,
    includeSharedBrain = true
  } = args
  const rawWtRoot = await resolveWorktreeRootPath(runtime, worktreeId, isAgentCaller, callerBotId)
  if (worktreeId && !rawWtRoot) {
    throw new Error(`Workspace "${worktreeId}" could not be resolved.`)
  }
  const candidates: string[] = []
  if (rawWtRoot) {
    candidates.push(rawWtRoot)
  }
  const botsRoot = botsRootFolder()
  if (botFolder) {
    candidates.push(botHomeFolder({ folder: botFolder }, botsRoot))
  }
  if (includeSharedBrain) {
    candidates.push(resolve(botsRoot, ZTC_SHARED_FOLDER_NAME))
  }

  const settled = await Promise.all(
    candidates.map(async (dir) => {
      try {
        return resolve(await realpathAcrossWslDriveMount(windowsFsPath(dir)))
      } catch {
        return null
      }
    })
  )
  const allowedRoots = settled.filter((root): root is string => root !== null)
  const worktreeRoot = rawWtRoot ? (settled[0] ?? null) : null
  if (worktreeId && !worktreeRoot) {
    throw new Error(`Workspace root directory for "${worktreeId}" does not exist.`)
  }
  return { worktreeRoot, allowedRoots }
}

/**
 * Resolves either inline text or a confined local file into a `GroundingSourceInput`.
 * Agent callers are strictly confined to their bot home, shared brain, or registered worktree root.
 */
export async function resolveArtifactSourceInput(args: {
  runtime: OrcaRuntimeService
  filePath?: string
  text?: string
  sourceLabel?: string
  worktreeId?: string
  isAgentCaller: boolean
  callerBotId?: string | null
  callerBotFolder: string | null
  includeSharedBrain?: boolean
}): Promise<GroundingSourceInput> {
  const {
    runtime,
    filePath,
    text,
    sourceLabel,
    worktreeId,
    isAgentCaller,
    callerBotId,
    callerBotFolder,
    includeSharedBrain = true
  } = args
  const normalizedFilePath = filePath?.trim() ? filePath : undefined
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
      label: sourceLabel?.trim() || 'inline-text',
      text: normalizedText,
      ...(worktreeId ? { worktreeId } : {})
    }
  }

  const requestedPath = normalizedFilePath!
  assertSafeSourceFilePath(requestedPath)

  const { worktreeRoot, allowedRoots } = await resolveAllowedRoots({
    runtime,
    worktreeId,
    isAgentCaller,
    callerBotId,
    botFolder: callerBotFolder,
    includeSharedBrain
  })
  const primaryRoot = worktreeRoot ?? allowedRoots[0] ?? null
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
  if (isAgentCaller && !allowedRoots.some((root) => isInsideRoot(root, resolvedCandidate))) {
    throw new Error(
      'Agent file reads are confined to the active workspace, bot home, or shared brain.'
    )
  }

  const realCandidate = resolve(await realpathAcrossWslDriveMount(windowsFsPath(resolvedCandidate)))
  const matchedRoot = allowedRoots.find((root) => isInsideRoot(root, realCandidate)) ?? null
  if (isAgentCaller && !matchedRoot) {
    throw new Error(
      'Agent file reads are confined to the active workspace, bot home, or shared brain.'
    )
  }
  if (isAgentCaller) {
    const otherBotDirs = (runtime.bots?.list?.() ?? [])
      .filter((b) => b.id !== callerBotId && b.folder)
      .map((b) => botHomeFolder({ folder: b.folder }, botsRootFolder()))
    const otherRealDirs = await Promise.all(
      otherBotDirs.map((dir) =>
        realpathAcrossWslDriveMount(windowsFsPath(dir)).then(resolve, () => null)
      )
    )
    if (otherRealDirs.some((dir) => dir !== null && isInsideRoot(dir, realCandidate))) {
      throw new Error('Agents cannot read files inside another bot home directory.')
    }
  }

  const workspacePath = matchedRoot
    ? relative(matchedRoot, realCandidate).replace(/\\/g, '/')
    : undefined
  const displayLabel = sourceLabel?.trim() || workspacePath || basename(realCandidate)
  const parsedDoc = await readGroundedDocumentFile(
    realCandidate,
    displayLabel,
    PELAGO_ARTIFACT_MAX_SOURCE_BYTES
  )

  return {
    kind: 'file',
    label: displayLabel,
    text: parsedDoc.text,
    ...(parsedDoc.mediaType ? { mediaType: parsedDoc.mediaType } : {}),
    ...(parsedDoc.pageCount !== undefined ? { pageCount: parsedDoc.pageCount } : {}),
    ...(parsedDoc.rawFileSha256 ? { rawFileSha256: parsedDoc.rawFileSha256 } : {}),
    ...(parsedDoc.pageLineRanges ? { pageLineRanges: parsedDoc.pageLineRanges } : {}),
    ...(workspacePath ? { workspacePath } : {}),
    absolutePath: realCandidate,
    ...(worktreeId ? { worktreeId } : {})
  }
}
