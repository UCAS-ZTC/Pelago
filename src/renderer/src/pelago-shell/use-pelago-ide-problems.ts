// Fine-grained Zustand hooks for Engineering Mode bottom dock Problems badge count & full diagnostics list.
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useTranslate } from '@/i18n/use-translate'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { joinPath } from '@/lib/path'
import { useAppStore } from '@/store/index'
import {
  computeWorktreeOpenFilesSignature,
  countMonacoMarkersForWorktree,
  EMPTY_GIT_ENTRIES,
  EMPTY_OPEN_FILES,
  isFailedCheckConclusion,
  MARKER_DEBOUNCE_MS,
  normalizeMarkerPath,
  readMonacoMarkersSnapshot,
  selectNonEditorProblemCountsPacked,
  selectWorkspaceProblemContext,
  unpackNonEditorProblemCounts,
  type MarkerCountSummary,
  type MarkerSnapshot,
  type PelagoIdeProblemItem
} from './pelago-ide-problems-helpers'

export type { PelagoIdeProblemItem }

/** Lightweight badge-count hook for PelagoIdeBottomDockHeader — zero whole-map / settings / openFiles subscriptions. */
export function usePelagoIdeProblemsBadgeCount(worktreeId: string | null): {
  errorCount: number
  warningCount: number
  totalCount: number
} {
  const packedNonEditorCounts = useAppStore((s) =>
    selectNonEditorProblemCountsPacked(s, worktreeId)
  )
  const nonEditorCounts = unpackNonEditorProblemCounts(packedNonEditorCounts)
  const openFilesSig = useAppStore((s) => computeWorktreeOpenFilesSignature(s.openFiles, worktreeId))
  const [markerCounts, setMarkerCounts] = useState<MarkerCountSummary>(() =>
    countMonacoMarkersForWorktree(worktreeId)
  )

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const applyCount = (): void => {
      const next = countMonacoMarkersForWorktree(worktreeId)
      setMarkerCounts((prev) =>
        prev.errorCount === next.errorCount && prev.warningCount === next.warningCount ? prev : next
      )
    }
    const scheduleCount = (): void => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        applyCount()
      }, MARKER_DEBOUNCE_MS)
    }
    applyCount()
    let disposeMarkers: { dispose: () => void } | undefined
    const attach = (): void => {
      disposeMarkers?.dispose()
      const reg = editorModelRegistry.get()
      disposeMarkers = reg?.editor.onDidChangeMarkers(scheduleCount)
    }
    attach()
    const unsubReg = editorModelRegistry.subscribe(() => {
      attach()
      applyCount()
    })
    return () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
      }
      disposeMarkers?.dispose()
      unsubReg()
    }
  }, [openFilesSig, worktreeId])

  const errorCount = nonEditorCounts.errorCount + markerCounts.errorCount
  const warningCount = nonEditorCounts.warningCount + markerCounts.warningCount
  return { errorCount, warningCount, totalCount: errorCount + warningCount }
}

export function usePelagoIdeProblems(worktreeId: string | null): {
  items: PelagoIdeProblemItem[]
  errorCount: number
  warningCount: number
  totalCount: number
  worktreePath: string | null
} {
  const t = useTranslate()
  const gitEntries = useAppStore((s) =>
    worktreeId ? (s.gitStatusByWorktree[worktreeId] ?? EMPTY_GIT_ENTRIES) : EMPTY_GIT_ENTRIES
  )
  const gitReadError = useAppStore((s) =>
    worktreeId ? s.gitStatusReadErrorByWorktree[worktreeId] : undefined
  )
  const trackedConflicts = useAppStore((s) =>
    worktreeId ? s.trackedConflictPathsByWorktree[worktreeId] : undefined
  )
  const worktreeFiles = useAppStore(
    useShallow((s) => {
      if (!worktreeId) {
        return EMPTY_OPEN_FILES
      }
      const matched = s.openFiles.filter((file) => file.worktreeId === worktreeId)
      return matched.length === 0 ? EMPTY_OPEN_FILES : matched
    })
  )
  const workspaceContext = useAppStore(
    useShallow((s) => selectWorkspaceProblemContext(s, worktreeId))
  )
  const checksEntry = useAppStore((s) =>
    workspaceContext.checksCacheKey ? s.checksCache[workspaceContext.checksCacheKey] : undefined
  )

  const [markers, setMarkers] = useState<MarkerSnapshot[]>(() => readMonacoMarkersSnapshot())
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const sync = (): void => setMarkers(readMonacoMarkersSnapshot())
    const scheduleSync = (): void => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        sync()
      }, MARKER_DEBOUNCE_MS)
    }
    sync()
    let disposeMarkers: { dispose: () => void } | undefined
    const attach = (): void => {
      disposeMarkers?.dispose()
      const reg = editorModelRegistry.get()
      disposeMarkers = reg?.editor.onDidChangeMarkers(scheduleSync)
    }
    attach()
    const unsubReg = editorModelRegistry.subscribe(() => {
      attach()
      sync()
    })
    return () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
      }
      disposeMarkers?.dispose()
      unsubReg()
    }
  }, [])

  const items = useMemo(() => {
    if (!worktreeId) {
      return []
    }
    const list: PelagoIdeProblemItem[] = []
    const conflictPaths = new Set<string>()
    for (const entry of gitEntries) {
      if (entry.conflictKind && entry.conflictStatus !== 'resolved_locally') {
        conflictPaths.add(entry.path)
        list.push({
          id: `conflict:${entry.path}`,
          severity: 'error',
          source: 'git-conflict',
          title: t('pelago.ide.problemConflictTitle', 'Git merge conflict: {{path}}', {
            path: entry.path
          }),
          detail: entry.conflictKind,
          relativePath: entry.path,
          filePath: workspaceContext.worktreePath
            ? joinPath(workspaceContext.worktreePath, entry.path)
            : entry.path,
          conflictEntry: entry
        })
      }
    }
    if (trackedConflicts) {
      for (const [relPath, kind] of Object.entries(trackedConflicts)) {
        if (!conflictPaths.has(relPath)) {
          list.push({
            id: `tracked-conflict:${relPath}`,
            severity: 'warning',
            source: 'git-conflict',
            title: t('pelago.ide.problemConflictTitle', 'Git merge conflict: {{path}}', {
              path: relPath
            }),
            detail: kind,
            relativePath: relPath,
            filePath: workspaceContext.worktreePath
              ? joinPath(workspaceContext.worktreePath, relPath)
              : relPath
          })
        }
      }
    }
    if (gitReadError) {
      list.push({
        id: 'git-status-error',
        severity: 'error',
        source: 'git-status',
        title: t('pelago.ide.problemGitStatusError', 'Source control status error'),
        detail: gitReadError
      })
    }
    for (const check of checksEntry?.data ?? []) {
      if (isFailedCheckConclusion(check.conclusion)) {
        list.push({
          id: `check:${check.name}`,
          severity: 'error',
          source: 'check',
          title: t('pelago.ide.problemCheckFailed', 'Check failed: {{name}}', { name: check.name }),
          detail: check.conclusion ?? check.status
        })
      }
    }
    for (const marker of markers) {
      const normRes = normalizeMarkerPath(marker.resourcePath)
      const matched = worktreeFiles.find((file) => {
        const normFile = normalizeMarkerPath(file.filePath)
        const normRel = normalizeMarkerPath(file.relativePath)
        return normRes === normFile || normRes.endsWith(`/${normRel}`)
      })
      if (!matched) {
        continue
      }
      list.push({
        id: marker.id,
        severity: marker.severity,
        source: 'editor',
        title: marker.message,
        detail: `${matched.relativePath}:${marker.line}:${marker.column}`,
        filePath: matched.filePath,
        relativePath: matched.relativePath,
        fileId: matched.id,
        line: marker.line,
        column: marker.column
      })
    }
    return list
  }, [
    checksEntry?.data,
    gitEntries,
    gitReadError,
    markers,
    t,
    trackedConflicts,
    worktreeFiles,
    worktreeId,
    workspaceContext.worktreePath
  ])

  let errorCount = 0
  let warningCount = 0
  for (const item of items) {
    if (item.severity === 'error') {
      errorCount += 1
    } else {
      warningCount += 1
    }
  }
  return {
    items,
    errorCount,
    warningCount,
    totalCount: items.length,
    worktreePath: workspaceContext.worktreePath
  }
}
