// Safe workspace-scoped new code file validation and creation for Engineering Mode's IDE Editor Stage.
import {
  captureFileExplorerOperationGuard,
  getFileExplorerOperationExecutionHostId,
  getFileExplorerOperationOwnerFromState
} from '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import { joinPath } from '@/lib/path'
import { getSelectedFolderTwinHostId } from '@/lib/workspace/ownership/folder-workspace-runtime-owner'
import { createRuntimePath } from '@/runtime/files/mutations/runtime-file-mutation-client'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store/index'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'

const MAX_RELATIVE_PATH_LENGTH = 240
const MAX_PATH_SEGMENTS = 16
const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:/
const WINDOWS_ILLEGAL_CHARS_RE = /[<>:"|?*]/
const WINDOWS_RESERVED_BASENAME_RE =
  /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00B9\u00B2\u00B3]|lpt[0-9\u00B9\u00B2\u00B3]) *(?:[.:]|$)/i

export type NewWorkspaceFilePathErrorCode =
  | 'empty'
  | 'absolute_path'
  | 'path_traversal'
  | 'directory_path'
  | 'invalid_chars'
  | 'too_long'

export type ValidatedWorkspaceFilePath =
  | { ok: true; relativePath: string }
  | { ok: false; code: NewWorkspaceFilePathErrorCode }

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/** Validates and normalizes a workspace-relative file path, blocking absolute and traversal paths. */
export function validateNewWorkspaceFilePath(raw: string): ValidatedWorkspaceFilePath {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, code: 'empty' }
  }
  if (trimmed.length > MAX_RELATIVE_PATH_LENGTH) {
    return { ok: false, code: 'too_long' }
  }
  if (hasControlChar(trimmed)) {
    return { ok: false, code: 'invalid_chars' }
  }
  const slashNormalized = trimmed.replaceAll('\\', '/')
  if (slashNormalized.startsWith('/') || WINDOWS_DRIVE_PREFIX_RE.test(slashNormalized)) {
    return { ok: false, code: 'absolute_path' }
  }
  if (slashNormalized.endsWith('/')) {
    return { ok: false, code: 'directory_path' }
  }
  const segments = slashNormalized.split('/')
  if (segments.length > MAX_PATH_SEGMENTS) {
    return { ok: false, code: 'too_long' }
  }
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      return { ok: false, code: 'path_traversal' }
    }
    if (
      WINDOWS_ILLEGAL_CHARS_RE.test(segment) ||
      segment.endsWith('.') ||
      segment.endsWith(' ') ||
      WINDOWS_RESERVED_BASENAME_RE.test(segment)
    ) {
      return { ok: false, code: 'invalid_chars' }
    }
  }
  return { ok: true, relativePath: segments.join('/') }
}

/** Creates an arbitrary file inside the active worktree on its owning host and opens it in the editor. */
export async function createWorkspaceCodeFile({
  worktreeId,
  rawPath,
  hostIdOverride = null
}: {
  worktreeId: string
  rawPath: string
  hostIdOverride?: string | null
}): Promise<
  | { ok: true; relativePath: string }
  | { ok: false; code: NewWorkspaceFilePathErrorCode | 'no_workspace' }
> {
  const validated = validateNewWorkspaceFilePath(rawPath)
  if (!validated.ok) {
    return validated
  }
  const state = useAppStore.getState()
  const trimmedHostOverride = hostIdOverride?.trim() || null
  const parsedHost = trimmedHostOverride ? parseExecutionHostId(trimmedHostOverride) : null
  if (trimmedHostOverride && !parsedHost) {
    return { ok: false, code: 'no_workspace' }
  }
  const resolvedHostId = parsedHost?.id ?? getSelectedFolderTwinHostId(state, worktreeId)
  const worktree = state.getKnownWorktreeById(worktreeId, resolvedHostId)
  if (!worktree?.path) {
    return { ok: false, code: 'no_workspace' }
  }
  const owner = getFileExplorerOperationOwnerFromState(state, worktreeId, resolvedHostId)
  if (owner.kind === 'unresolved') {
    return { ok: false, code: 'no_workspace' }
  }
  if (parsedHost && getFileExplorerOperationExecutionHostId(owner) !== parsedHost.id) {
    return { ok: false, code: 'no_workspace' }
  }
  const operationGuard = captureFileExplorerOperationGuard(worktreeId, owner)
  const route = operationGuard.route
  if (parsedHost) {
    const routeMatchesHost =
      parsedHost.kind === 'runtime'
        ? route.target.kind === 'environment' &&
          route.target.environmentId === parsedHost.environmentId
        : route.target.kind === 'local' && route.expectedExecutionHostId === parsedHost.id
    if (!routeMatchesHost) {
      return { ok: false, code: 'no_workspace' }
    }
  }
  const fullPath = joinPath(worktree.path, validated.relativePath)
  const fileContext = {
    target: route.target,
    worktreeId,
    worktreePath: worktree.path,
    connectionId: route.connectionId,
    expectedExecutionHostId: route.expectedExecutionHostId,
    expectedSshTargetId: route.expectedSshTargetId,
    expectedSshConnectionGeneration: route.expectedSshConnectionGeneration
  }
  operationGuard.assertCurrent()
  await createRuntimePath(fileContext, fullPath, 'file')
  const postState = useAppStore.getState()
  let guardStillCurrent = true
  try {
    operationGuard.assertCurrent()
  } catch {
    guardStillCurrent = false
  }
  if (guardStillCurrent && postState.activeWorktreeId === worktreeId) {
    const runtimeEnvironmentId = runtimeTargetEnvironmentId(route.target)
    postState.openFile(
      {
        filePath: fullPath,
        relativePath: validated.relativePath,
        worktreeId,
        runtimeEnvironmentId: runtimeEnvironmentId ?? undefined,
        language: detectLanguage(validated.relativePath),
        mode: 'edit'
      },
      {
        preview: false,
        focusEditor: true,
        suppressActiveRuntimeFallback: runtimeEnvironmentId === null
      }
    )
  }
  return { ok: true, relativePath: validated.relativePath }
}
