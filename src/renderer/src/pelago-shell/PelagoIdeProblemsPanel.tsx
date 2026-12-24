// Engineering Mode bottom dock Problems panel: aggregates Git conflicts, check failures, and active Monaco diagnostics.
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileWarning, GitMerge, ShieldAlert, XCircle } from 'lucide-react'
import type * as Monaco from 'monaco-editor'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { joinPath } from '@/lib/path'
import { useAppStore } from '@/store/index'
import { prChecksCacheSuffix } from '@/store/github/cache/cache-identity'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getGitHubPRCacheKey, getGitHubRepoCacheKey } from '../../../shared/github/cache/github-cache-key'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { setPelagoIdeBottomTab, setPelagoIdeLeftTab } from './pelago-ide-layout-store'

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

type MarkerSnapshot = {
  id: string
  resourcePath: string
  resourceUri: string
  severity: 'error' | 'warning'
  message: string
  line: number
  column: number
  sourceLabel?: string
}

const EMPTY_GIT_ENTRIES: GitStatusEntry[] = []

function readMonacoMarkersSnapshot(): MarkerSnapshot[] {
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

function normalizeMarkerPath(value: string): string {
  return value.replace(/\\/g, '/').toLowerCase()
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
  const openFiles = useAppStore((s) => s.openFiles)
  const activeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const settings = useAppStore((s) => s.settings)
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const detectedWorktreesByRepo = useAppStore((s) => s.detectedWorktreesByRepo)
  const floatingWorkspacePath = useAppStore((s) => s.floatingWorkspacePath)

  const workspaceContext = useMemo(() => {
    if (!worktreeId) { return { worktreePath: null, prCacheKey: '', branch: '' } }
    const wt = findKnownWorktreeById(
      { repos, worktreesByRepo, folderWorkspaces, detectedWorktreesByRepo, floatingWorkspacePath },
      worktreeId,
      activeExecutionHostId ?? undefined
    )
    if (!wt) { return { worktreePath: null, prCacheKey: '', branch: '' } }
    const repo = repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wt.hostId ?? LOCAL_EXECUTION_HOST_ID))
    const branch = wt.branch?.replace(/^refs\/heads\//, '') ?? ''
    const prCacheKey =
      repo && branch
        ? getGitHubPRCacheKey(repo.path, repo.id, branch, settings, repo.connectionId, repo.executionHostId, true)
        : ''
    return {
      worktreePath: wt.path, prCacheKey, branch,
      repoPath: repo?.path, repoId: repo?.id, connectionId: repo?.connectionId, executionHostId: repo?.executionHostId
    }
  }, [
    activeExecutionHostId, detectedWorktreesByRepo, floatingWorkspacePath,
    folderWorkspaces, repos, settings, worktreeId, worktreesByRepo
  ])

  const pr = useAppStore((s) =>
    workspaceContext.prCacheKey ? s.prCache[workspaceContext.prCacheKey]?.data : undefined
  )
  const checksCacheKey =
    workspaceContext.repoPath && pr?.number
      ? getGitHubRepoCacheKey(
          workspaceContext.repoPath, workspaceContext.repoId, prChecksCacheSuffix(pr.number, pr.prRepo),
          settings, workspaceContext.connectionId, workspaceContext.executionHostId, true
        )
      : ''
  const checksEntry = useAppStore((s) => (checksCacheKey ? s.checksCache[checksCacheKey] : undefined))

  const [markers, setMarkers] = useState<MarkerSnapshot[]>(() => readMonacoMarkersSnapshot())
  useEffect(() => {
    const sync = (): void => setMarkers(readMonacoMarkersSnapshot())
    sync()
    let disposeMarkers: { dispose: () => void } | undefined
    const attach = (): void => {
      disposeMarkers?.dispose()
      const reg = editorModelRegistry.get()
      disposeMarkers = reg?.editor.onDidChangeMarkers(() => sync())
    }
    attach()
    const unsubReg = editorModelRegistry.subscribe(() => {
      attach()
      sync()
    })
    return () => {
      disposeMarkers?.dispose()
      unsubReg()
    }
  }, [])

  const items = useMemo(() => {
    if (!worktreeId) { return [] }
    const list: PelagoIdeProblemItem[] = []
    const conflictPaths = new Set<string>()
    for (const entry of gitEntries) {
      if (entry.conflictKind && entry.conflictStatus !== 'resolved_locally') {
        conflictPaths.add(entry.path)
        list.push({
          id: `conflict:${entry.path}`, severity: 'error', source: 'git-conflict',
          title: t('pelago.ide.problemConflictTitle', 'Git merge conflict: {{path}}', { path: entry.path }),
          detail: entry.conflictKind, relativePath: entry.path,
          filePath: workspaceContext.worktreePath ? joinPath(workspaceContext.worktreePath, entry.path) : entry.path,
          conflictEntry: entry
        })
      }
    }
    if (trackedConflicts) {
      for (const [relPath, kind] of Object.entries(trackedConflicts)) {
        if (!conflictPaths.has(relPath)) {
          list.push({
            id: `tracked-conflict:${relPath}`, severity: 'warning', source: 'git-conflict',
            title: t('pelago.ide.problemConflictTitle', 'Git merge conflict: {{path}}', { path: relPath }),
            detail: kind, relativePath: relPath,
            filePath: workspaceContext.worktreePath ? joinPath(workspaceContext.worktreePath, relPath) : relPath
          })
        }
      }
    }
    if (gitReadError) {
      list.push({
        id: 'git-status-error', severity: 'error', source: 'git-status',
        title: t('pelago.ide.problemGitStatusError', 'Source control status error'), detail: gitReadError
      })
    }
    for (const check of checksEntry?.data ?? []) {
      const conclusion = check.conclusion?.toLowerCase()
      if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'action_required') {
        list.push({
          id: `check:${check.name}`, severity: 'error', source: 'check',
          title: t('pelago.ide.problemCheckFailed', 'Check failed: {{name}}', { name: check.name }),
          detail: check.conclusion ?? check.status
        })
      }
    }
    const worktreeFiles = openFiles.filter((file) => file.worktreeId === worktreeId)
    for (const marker of markers) {
      const normRes = normalizeMarkerPath(marker.resourcePath)
      const matched = worktreeFiles.find((file) => {
        const normFile = normalizeMarkerPath(file.filePath)
        const normRel = normalizeMarkerPath(file.relativePath)
        return normRes === normFile || normRes.endsWith(`/${normRel}`)
      })
      if (!matched) { continue }
      list.push({
        id: marker.id, severity: marker.severity, source: 'editor', title: marker.message,
        detail: `${matched.relativePath}:${marker.line}:${marker.column}`,
        filePath: matched.filePath, relativePath: matched.relativePath,
        fileId: matched.id, line: marker.line, column: marker.column
      })
    }
    return list
  }, [checksEntry?.data, gitEntries, gitReadError, markers, openFiles, t, trackedConflicts, worktreeId, workspaceContext.worktreePath])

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

export function PelagoIdeProblemsPanel(): React.JSX.Element {
  const t = useTranslate()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const { items, errorCount, warningCount, worktreePath } = usePelagoIdeProblems(activeWorktreeId)

  const handleOpenProblem = (item: PelagoIdeProblemItem): void => {
    const store = useAppStore.getState()
    if (item.source === 'check') {
      setPelagoIdeBottomTab('checks')
      return
    }
    if (item.source === 'git-status') {
      setPelagoIdeLeftTab('source-control')
      return
    }
    if (item.source === 'git-conflict' && item.conflictEntry && activeWorktreeId && worktreePath) {
      store.openConflictFile(
        activeWorktreeId,
        worktreePath,
        item.conflictEntry,
        detectLanguage(item.conflictEntry.path)
      )
      return
    }
    if (item.fileId && item.filePath) {
      store.setActiveFile(item.fileId, activeWorktreeId ?? undefined)
      if (item.line) {
        store.setPendingEditorReveal({
          fileId: item.fileId,
          filePath: item.filePath,
          line: item.line,
          column: item.column ?? 1,
          matchLength: 0
        })
      }
      return
    }
    if (item.filePath && activeWorktreeId) {
      const rel = item.relativePath ?? item.filePath
      store.openFile({
        filePath: item.filePath,
        relativePath: rel,
        worktreeId: activeWorktreeId,
        language: detectLanguage(item.filePath),
        mode: 'edit'
      })
    }
  }

  if (items.length === 0) {
    return (
      <div
        data-pelago-ide-problems-empty=""
        className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-6 text-center select-none"
      >
        <CheckCircle2 className="size-6 text-workspace-status-review/80" aria-hidden />
        <p className="text-xs font-medium text-foreground">
          {t('pelago.ide.noProblemsTitle', '没有发现问题')}
        </p>
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.ide.noProblemsDesc',
            '当前工作区没有合并冲突、检查失败或编辑器诊断错误。'
          )}
        </p>
      </div>
    )
  }

  return (
    <div data-pelago-ide-problems-panel="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-6 shrink-0 items-center gap-3 border-b border-border/60 bg-sidebar/30 px-3 text-3xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <XCircle className="size-3 text-destructive" aria-hidden />
          {t('pelago.ide.problemsErrorsCount', '{{count}} 个错误', { count: errorCount })}
        </span>
        <span className="inline-flex items-center gap-1">
          <AlertTriangle className="size-3 text-status-warning-text" aria-hidden />
          {t('pelago.ide.problemsWarningsCount', '{{count}} 个警告', { count: warningCount })}
        </span>
      </div>
      <ul className="scrollbar-sleek flex-1 divide-y divide-border/50 overflow-y-auto">
        {items.map((item) => {
          const isError = item.severity === 'error'
          const Icon =
            item.source === 'git-conflict'
              ? GitMerge
              : item.source === 'check'
                ? ShieldAlert
                : isError
                  ? XCircle
                  : FileWarning
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => handleOpenProblem(item)}
                className="flex w-full cursor-pointer items-start gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-accent/55 focus-visible:bg-accent/55 focus-visible:outline-none"
              >
                <Icon
                  className={cn(
                    'mt-0.5 size-3.5 shrink-0',
                    isError ? 'text-destructive' : 'text-status-warning-text'
                  )}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-foreground">{item.title}</div>
                  {item.detail ? (
                    <div className="truncate font-mono text-3xs text-muted-foreground">
                      {item.detail}
                    </div>
                  ) : null}
                </div>
                {item.line ? (
                  <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                    [{item.line}, {item.column ?? 1}]
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default PelagoIdeProblemsPanel
