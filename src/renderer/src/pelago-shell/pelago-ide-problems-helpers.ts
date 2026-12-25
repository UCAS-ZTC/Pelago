// Pure store selectors and Monaco marker readers backing Engineering Mode Problems badge & panel hooks.
import type * as Monaco from 'monaco-editor'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { useAppStore } from '@/store/index'
import { prChecksCacheSuffix } from '@/store/github/cache/cache-identity'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  getGitHubPRCacheKey,
  getGitHubRepoCacheKey
} from '../../../shared/github/cache/github-cache-key'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'

export type PelagoIdeProblemItem = {
  id: string
  severity: 'error' | 'warning'
  source: 'git-conflict' | 'git-status' | 'check' | 'editor'
  title: string
  detail?: string
  filePath?: string
  relativePath?: string
  fileId?: string
  line?: number
  column?: number
  conflictEntry?: GitStatusEntry
}

export type MarkerSnapshot = {
  id: string
  resourcePath: string
  resourceUri: string
  severity: 'error' | 'warning'
  message: string
  line: number
  column: number
  sourceLabel?: string
}

export type MarkerCountSummary = {
  errorCount: number
  warningCount: number
}

export type AppStoreState = ReturnType<typeof useAppStore.getState>

export const EMPTY_GIT_ENTRIES: readonly GitStatusEntry[] = []
export const EMPTY_OPEN_FILES: readonly OpenFile[] = []
export const EMPTY_WORKSPACE_CONTEXT = { worktreePath: null as string | null, checksCacheKey: '' }
export const ZERO_MARKER_COUNTS: MarkerCountSummary = { errorCount: 0, warningCount: 0 }
export const MARKER_DEBOUNCE_MS = 250

export function normalizeMarkerPath(value: string): string {
  return value.replace(/\\/g, '/').toLowerCase()
}

export function isFailedCheckConclusion(conclusion: string | null | undefined): boolean {
  const lower = conclusion?.toLowerCase()
  return lower === 'failure' || lower === 'timed_out' || lower === 'action_required'
}

export function readMonacoMarkersSnapshot(): MarkerSnapshot[] {
  const reg = editorModelRegistry.get()
  if (!reg) {
    return []
  }
  const markers: readonly Monaco.editor.IMarker[] = reg.editor.getModelMarkers({})
  const out: MarkerSnapshot[] = []
  for (let i = 0; i < markers.length; i += 1) {
    const marker = markers[i]
    if (!marker || marker.severity < 4) {
      continue
    }
    const severity: 'error' | 'warning' = marker.severity >= 8 ? 'error' : 'warning'
    out.push({
      id: `monaco:${marker.resource.toString()}:${marker.startLineNumber}:${marker.startColumn}:${i}`,
      resourcePath: marker.resource.path,
      resourceUri: marker.resource.toString(),
      severity,
      message: marker.message,
      line: marker.startLineNumber,
      column: marker.startColumn,
      sourceLabel: marker.source
    })
  }
  return out
}

export function selectWorkspaceProblemContext(
  state: AppStoreState,
  worktreeId: string | null
): { worktreePath: string | null; checksCacheKey: string } {
  if (!worktreeId) {
    return EMPTY_WORKSPACE_CONTEXT
  }
  const wt = findKnownWorktreeById(
    state,
    worktreeId,
    state.activeWorkspaceExecutionHostId ?? undefined
  )
  if (!wt) {
    return EMPTY_WORKSPACE_CONTEXT
  }
  const repo = state.repos.find((r) =>
    repoMatchesHostIdentity(r, wt.repoId, wt.hostId ?? LOCAL_EXECUTION_HOST_ID)
  )
  const branch = wt.branch?.replace(/^refs\/heads\//, '') ?? ''
  const prCacheKey =
    repo && branch
      ? getGitHubPRCacheKey(
          repo.path,
          repo.id,
          branch,
          state.settings,
          repo.connectionId,
          repo.executionHostId,
          true
        )
      : ''
  const pr = prCacheKey ? state.prCache[prCacheKey]?.data : undefined
  const checksCacheKey =
    repo?.path && pr?.number
      ? getGitHubRepoCacheKey(
          repo.path,
          repo.id,
          prChecksCacheSuffix(pr.number, pr.prRepo),
          state.settings,
          repo.connectionId,
          repo.executionHostId,
          true
        )
      : ''
  return { worktreePath: wt.path, checksCacheKey }
}

const COUNT_STRIDE = 1_048_576

export function selectNonEditorProblemCountsPacked(
  state: AppStoreState,
  worktreeId: string | null
): number {
  if (!worktreeId) {
    return 0
  }
  const gitEntries = state.gitStatusByWorktree[worktreeId] ?? EMPTY_GIT_ENTRIES
  const gitReadError = state.gitStatusReadErrorByWorktree[worktreeId]
  const trackedConflicts = state.trackedConflictPathsByWorktree[worktreeId]
  const { checksCacheKey } = selectWorkspaceProblemContext(state, worktreeId)
  const checks = checksCacheKey ? state.checksCache[checksCacheKey]?.data : undefined

  let errorCount = 0
  let warningCount = 0
  const conflictPaths = new Set<string>()
  for (const entry of gitEntries) {
    if (entry.conflictKind && entry.conflictStatus !== 'resolved_locally') {
      conflictPaths.add(entry.path)
      errorCount += 1
    }
  }
  if (trackedConflicts) {
    for (const relPath of Object.keys(trackedConflicts)) {
      if (!conflictPaths.has(relPath)) {
        warningCount += 1
      }
    }
  }
  if (gitReadError) {
    errorCount += 1
  }
  for (const check of checks ?? []) {
    if (isFailedCheckConclusion(check.conclusion)) {
      errorCount += 1
    }
  }
  return errorCount * COUNT_STRIDE + Math.min(warningCount, COUNT_STRIDE - 1)
}

export function unpackNonEditorProblemCounts(packed: number): MarkerCountSummary {
  if (packed === 0) {
    return ZERO_MARKER_COUNTS
  }
  const warningCount = packed % COUNT_STRIDE
  const errorCount = (packed - warningCount) / COUNT_STRIDE
  return { errorCount, warningCount }
}

export function computeWorktreeOpenFilesSignature(
  openFiles: readonly OpenFile[],
  worktreeId: string | null
): string {
  if (!worktreeId) {
    return ''
  }
  let signature = ''
  for (const file of openFiles) {
    if (file.worktreeId === worktreeId) {
      signature += `${file.id}\0${file.filePath}\0${file.relativePath}\n`
    }
  }
  return signature
}

export function countMonacoMarkersForWorktree(worktreeId: string | null): MarkerCountSummary {
  if (!worktreeId) {
    return ZERO_MARKER_COUNTS
  }
  const reg = editorModelRegistry.get()
  if (!reg) {
    return ZERO_MARKER_COUNTS
  }
  const markers: readonly Monaco.editor.IMarker[] = reg.editor.getModelMarkers({})
  if (markers.length === 0) {
    return ZERO_MARKER_COUNTS
  }
  const worktreeFiles = useAppStore
    .getState()
    .openFiles.filter((file) => file.worktreeId === worktreeId)
  if (worktreeFiles.length === 0) {
    return ZERO_MARKER_COUNTS
  }
  const normalizedFiles = worktreeFiles.map((file) => ({
    filePath: normalizeMarkerPath(file.filePath),
    relativeSuffix: `/${normalizeMarkerPath(file.relativePath)}`
  }))
  let errorCount = 0
  let warningCount = 0
  for (const marker of markers) {
    if (!marker || marker.severity < 4) {
      continue
    }
    const normRes = normalizeMarkerPath(marker.resource.path)
    const matched = normalizedFiles.some(
      (entry) => normRes === entry.filePath || normRes.endsWith(entry.relativeSuffix)
    )
    if (!matched) {
      continue
    }
    if (marker.severity >= 8) {
      errorCount += 1
    } else {
      warningCount += 1
    }
  }
  return errorCount === 0 && warningCount === 0
    ? ZERO_MARKER_COUNTS
    : { errorCount, warningCount }
}
