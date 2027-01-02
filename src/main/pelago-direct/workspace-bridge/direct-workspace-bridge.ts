// Unified workspace file & command bridge contract + session registry + POSIX containment helpers.
import { posix } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { isPelagoDataDirName } from '../../../shared/app-lifecycle/pelago-data-places'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { ReadOnlySessionMode } from '../../bots/bot-look-around-policy'
import type { StructuredChildCliAuthMode } from '../../runtime/agent-session/environment/structured-session-child-env'
import type { ExternalWriteScope } from '../../bots/owner-named-places/owner-named-write-policy'
import type { DirectToolDiff } from '../pelago-direct-file-io'
import type { DirectHashlineEditResult } from '../pelago-direct-hashline-file-io'
import { withLineEndingsOf } from '../pelago-direct-line-endings'
import { assertCleanRawPath, PathSandboxError } from '../pelago-direct-path-primitives'
import type { CommandLife } from '../pelago-direct-command-life'
import type { DirectShellResult } from '../pelago-direct-shell-runner'
import type { RtkFinopsRecorderTarget } from '../pelago-direct-rtk-output-filter'

export const WORKSPACE_BRIDGE_MAX_DIFF_COMBINED_BYTES = 512 * 1024

export const WORKSPACE_PROTECTED_SEGMENTS = new Set([
  '.git',
  '.husky',
  '.githooks',
  '.gitattributes',
  '.gitmodules'
])

export type DirectBridgeReadOptions = {
  maxBytes?: number
  signal?: AbortSignal
  readonlyAllowedDirs?: readonly string[]
  registeredProjectDirs?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  writableAllowedDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
}

export type DirectBridgeWriteOptions = {
  signal?: AbortSignal
  writableAllowedDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  exclusiveCreate?: boolean
}

export type DirectBridgeListArgs = {
  path?: string
  query?: string
  maxResults?: number
}

export type DirectBridgeGrepArgs = {
  pattern: string
  path?: string
  glob?: string
  caseSensitive?: boolean
  regex?: boolean
  maxResults?: number
}

export type DirectBridgeRunCommandArgs = {
  command: string
  cwd?: string
  /** Null for a program that stays until its signal ends it. */
  timeoutMs?: number | null
  /** Given for a command that is not ended for its length. */
  life?: CommandLife
  sessionId: string
  spawnToken?: string
  botToolsToken?: string
  cliAuthMode?: StructuredChildCliAuthMode
  stripAmbientOrcaAuth?: boolean
  baseEnv?: Readonly<Record<string, string | undefined>>
  vaultSecrets?: readonly string[]
  readonlyAllowedDirs?: readonly string[]
  registeredProjectDirs?: readonly string[]
  writableAllowedDirs?: readonly string[]
  subordinateHomes?: readonly string[]
  actsForOwner?: boolean
  governancePolicy?: PelagoGovernancePolicy
  readOnlyMode?: ReadOnlySessionMode | null
  isStructuredWorkerSession?: boolean
  rtkOutputCompression?: boolean
  rtkFinopsLedger?: RtkFinopsRecorderTarget | null
  botId?: string
  signal?: AbortSignal
}

export type DirectWorkspaceBridge = {
  readonly kind: 'local' | 'runtime' | 'ssh'
  readonly rootPath: string
  assertDirectoryExists(signal?: AbortSignal): Promise<void>
  readTextFile(
    rawPath: string,
    opts?: DirectBridgeReadOptions
  ): Promise<{ text: string; rawBytes: Buffer; displayPath: string; resolvedPath: string }>
  readBinaryFile(
    rawPath: string,
    opts?: DirectBridgeReadOptions
  ): Promise<{ buffer: Buffer; displayPath: string; resolvedPath: string }>
  writeTextFile(
    rawPath: string,
    content: string,
    opts?: DirectBridgeWriteOptions
  ): Promise<{ created: boolean; displayPath: string; byteLength: number; diff?: DirectToolDiff }>
  editTextFile(
    rawPath: string,
    oldText: string,
    newText: string,
    replaceAll: boolean,
    opts?: DirectBridgeWriteOptions
  ): Promise<
    | { replacements: number; after: string; displayPath: string; diff?: DirectToolDiff }
    | { errorText: string }
  >
  editHashlineFile(
    rawPath: string,
    rawEdits: readonly unknown[],
    opts?: DirectBridgeWriteOptions
  ): Promise<DirectHashlineEditResult>
  deleteFile(rawPath: string, opts?: DirectBridgeWriteOptions): Promise<{ displayPath: string }>
  listFiles(
    args: DirectBridgeListArgs,
    opts?: DirectBridgeReadOptions
  ): Promise<{ text: string; isError: boolean }>
  grep(
    args: DirectBridgeGrepArgs,
    opts?: DirectBridgeReadOptions
  ): Promise<{ text: string; isError: boolean }>
  runCommand(args: DirectBridgeRunCommandArgs): Promise<DirectShellResult>
  computeDiff(
    displayPath: string,
    oldName: string,
    oldStr: string,
    newStr: string
  ): DirectToolDiff | undefined
}

const sessionBridgeRegistry = new Map<string, DirectWorkspaceBridge>()

export function registerSessionWorkspaceBridge(
  sessionId: string,
  bridge: DirectWorkspaceBridge
): void {
  if (sessionId) {
    sessionBridgeRegistry.set(sessionId, bridge)
  }
}

export function getSessionWorkspaceBridge(sessionId: string): DirectWorkspaceBridge | undefined {
  return sessionId ? sessionBridgeRegistry.get(sessionId) : undefined
}

export function unregisterSessionWorkspaceBridge(sessionId: string): void {
  if (sessionId) {
    sessionBridgeRegistry.delete(sessionId)
  }
}

export function computeBridgeDiff(
  displayPath: string,
  oldName: string,
  oldStr: string,
  newStr: string
): DirectToolDiff | undefined {
  if (
    Buffer.byteLength(oldStr, 'utf8') + Buffer.byteLength(newStr, 'utf8') >
    WORKSPACE_BRIDGE_MAX_DIFF_COMBINED_BYTES
  ) {
    return undefined
  }
  const patch = createTwoFilesPatch(oldName, `b/${displayPath}`, oldStr, newStr, '', '', {
    context: 3,
    maxEditLength: 4096
  })
  return patch ? { path: displayPath, patch } : undefined
}

export function normalizeRemotePosixRoot(rootPath: string): string {
  const slashNorm = rootPath.trim().replaceAll('\\', '/')
  if (!slashNorm.startsWith('/') || slashNorm.startsWith('//')) {
    throw new PathSandboxError(
      `Remote POSIX/SFTP workspace root must be an absolute POSIX path: "${rootPath}".`
    )
  }
  return posix.normalize(slashNorm).replace(/\/+$/, '') || '/'
}

const WIN_DRIVE_ROOT_RE = /^([A-Za-z]):(\/.*)$/

export function normalizeRuntimeWorkspaceRoot(rootPath: string): string {
  const slashNorm = rootPath.trim().replaceAll('\\', '/')
  const winMatch = WIN_DRIVE_ROOT_RE.exec(slashNorm)
  if (winMatch) {
    const drive = winMatch[1]!.toUpperCase()
    const rest = posix.normalize(winMatch[2]!).replace(/\/+$/, '') || '/'
    return `${drive}:${rest}`
  }
  if (slashNorm.startsWith('/') && !slashNorm.startsWith('//')) {
    return posix.normalize(slashNorm).replace(/\/+$/, '') || '/'
  }
  throw new PathSandboxError(
    `Remote runtime workspace root must be an absolute POSIX or Windows path: "${rootPath}".`
  )
}

export function resolveRuntimeWorkspacePath(
  remoteRoot: string,
  rawPath: string
): { rootPosix: string; targetPosix: string; displayPath: string } {
  const rootNorm = normalizeRuntimeWorkspaceRoot(remoteRoot)
  const rootWin = WIN_DRIVE_ROOT_RE.exec(rootNorm)
  if (!rootWin) {
    return resolveRemotePosixPath(rootNorm, rawPath)
  }
  const cleaned = assertCleanRawPath(rawPath).replaceAll('\\', '/')
  const rootDrive = rootWin[1]!.toUpperCase()
  const rootRest = rootWin[2]!
  let targetRest: string
  const candWin = WIN_DRIVE_ROOT_RE.exec(cleaned)
  if (candWin) {
    if (candWin[1]!.toUpperCase() !== rootDrive) {
      throw new PathSandboxError(`Path "${rawPath}" escapes workspace directory "${remoteRoot}".`)
    }
    targetRest = posix.normalize(candWin[2]!).replace(/\/+$/, '') || '/'
  } else if (cleaned.startsWith('/') || /^[A-Za-z]:/.test(cleaned)) {
    throw new PathSandboxError(`Path "${rawPath}" escapes workspace directory "${remoteRoot}".`)
  } else {
    targetRest = posix.normalize(posix.join(rootRest, cleaned)).replace(/\/+$/, '') || '/'
  }
  const rel = posix.relative(rootRest, targetRest)
  if (rel === '..' || rel.startsWith('../') || posix.isAbsolute(rel)) {
    throw new PathSandboxError(`Path "${rawPath}" escapes workspace directory "${remoteRoot}".`)
  }
  const displayPath = rel === '' ? '.' : rel
  if (displayPath.split('/').some((seg) => seg === '..')) {
    throw new PathSandboxError(`Path "${rawPath}" escapes workspace directory.`)
  }
  return { rootPosix: rootNorm, targetPosix: `${rootDrive}:${targetRest}`, displayPath }
}

export function resolveRemotePosixPath(
  remoteRoot: string,
  rawPath: string
): { rootPosix: string; targetPosix: string; displayPath: string } {
  const cleaned = assertCleanRawPath(rawPath).replaceAll('\\', '/')
  const rootPosix = normalizeRemotePosixRoot(remoteRoot)
  const targetPosix = cleaned.startsWith('/')
    ? posix.normalize(cleaned)
    : posix.normalize(posix.join(rootPosix, cleaned))
  const rel = posix.relative(rootPosix, targetPosix)
  if (rel === '..' || rel.startsWith('../') || posix.isAbsolute(rel)) {
    throw new PathSandboxError(
      `Path "${rawPath}" escapes workspace directory "${remoteRoot}".`
    )
  }
  const displayPath = rel === '' ? '.' : rel
  const segments = displayPath === '.' ? [] : displayPath.split('/').filter(Boolean)
  if (segments.some((seg) => seg === '..')) {
    throw new PathSandboxError(`Path "${rawPath}" escapes workspace directory.`)
  }
  return { rootPosix, targetPosix, displayPath }
}

export function assertProtectedRemoteWorkspacePath(displayPath: string): void {
  if (displayPath === '.') {
    throw new PathSandboxError('Cannot overwrite or delete the workspace root directory.')
  }
  const lower = displayPath.toLowerCase()
  const segments = lower.split('/').filter(Boolean)
  if (segments.some(isPelagoDataDirName)) {
    throw new PathSandboxError(
      'Cannot modify protected Pelago configuration files from coding tools.'
    )
  }
  if (segments.some((seg) => WORKSPACE_PROTECTED_SEGMENTS.has(seg))) {
    throw new PathSandboxError(
      'Cannot modify protected git hook, git metadata, or git config files from coding tools.'
    )
  }
}

export function applyTextEditReplacement(
  displayPath: string,
  before: string,
  givenOldText: string,
  givenNewText: string,
  replaceAll: boolean
): { after: string; count: number } | { errorText: string } {
  const oldText = before.includes(givenOldText) ? givenOldText : withLineEndingsOf(before, givenOldText)
  const newText = withLineEndingsOf(before, givenNewText)
  const firstIdx = before.indexOf(oldText)
  if (firstIdx === -1) {
    return { errorText: `edit_file failed: exact "old_text" not found in ${displayPath}.` }
  }
  if (replaceAll) {
    const parts = before.split(oldText)
    return { after: parts.join(newText), count: parts.length - 1 }
  }
  if (before.includes(oldText, firstIdx + oldText.length)) {
    return {
      errorText: `edit_file failed: "old_text" matched multiple locations in ${displayPath}; provide more context or set replace_all: true.`
    }
  }
  return {
    after: `${before.slice(0, firstIdx)}${newText}${before.slice(firstIdx + oldText.length)}`,
    count: 1
  }
}

export { withTempRemoteDocumentFile } from './remote-temp-document-file'

/** An empty folder, or only no file of that name: an employee tells its owner which. */
export function noFilesText(folder: string, query: string | undefined, present: number, sharedFolders: readonly string[] = []): string {
  if (present === 0) {
    return `No files found under ${folder}. (Directory is currently empty; do not use run_shell ls/dir to re-check.)`
  }
  const elsewhere = sharedFolders.length > 0 ? ` The shared folders are searched by giving one as path: ${sharedFolders.join(', ')}.` : ''
  return `No file under ${folder} has "${query}" in its name; there are ${present} other files.${elsewhere}`
}
