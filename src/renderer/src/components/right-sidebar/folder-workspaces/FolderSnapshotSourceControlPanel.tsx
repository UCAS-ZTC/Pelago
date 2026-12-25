import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  History,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldAlert
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { cn } from '@/lib/class-names'
import { joinPath } from '@/lib/path'
import {
  createFolderSnapshotCheckpoint,
  ensureFolderSnapshotBaseline,
  getFolderSnapshotStatusDiff,
  rollbackFolderSnapshot,
  type FolderSnapshotTargetArgs
} from '@/runtime/filesystem/folder-snapshot-client'
import { useAppStore } from '@/store/index'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import type {
  FolderSnapshotChangeEntry,
  FolderSnapshotChangeStatus,
  FolderSnapshotStatusDiffResult,
  FolderSnapshotSummary
} from '../../../../../shared/rpc-contract/filesystem/folder-snapshot-params'

type FolderSnapshotSourceControlPanelProps = {
  workspaceId: string
  sourceDir: string
  workspaceName?: string
  executionHostId?: string | null
  runtimeEnvironmentId?: string | null
  connectionId?: string | null
}

function emptyDiffResult(summary: FolderSnapshotSummary): FolderSnapshotStatusDiffResult {
  return { summary, changedFileCount: 0, addedCount: 0, modifiedCount: 0, deletedCount: 0, addedLines: 0, removedLines: 0, changes: [] }
}

function statusLetter(status: FolderSnapshotChangeStatus): string {
  return status === 'added' ? 'A' : status === 'deleted' ? 'D' : 'M'
}

function buildDiffLines(
  path: string,
  hunk: string
): { id: string; text: string; kind: 'add' | 'del' | 'meta' | 'ctx' }[] {
  return hunk.split(/\r?\n/).map((text, idx) => {
    const isMeta =
      text.startsWith('+++') || text.startsWith('---') || text.startsWith('@@') || text.startsWith('===')
    const kind = isMeta ? 'meta' : text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : 'ctx'
    return { id: `${path}#${idx + 1}`, text, kind }
  })
}

export const FolderSnapshotSourceControlPanel = memo(function FolderSnapshotSourceControlPanel({
  workspaceId,
  sourceDir,
  workspaceName,
  executionHostId,
  runtimeEnvironmentId,
  connectionId
}: FolderSnapshotSourceControlPanelProps) {
  const t = useTranslate()
  useUiLanguageRevision()
  const [statusResult, setStatusResult] = useState<FolderSnapshotStatusDiffResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<'checkpoint' | 'rollback' | 'restore' | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set())
  const requestSeqRef = useRef(0)

  const targetArgs = useMemo<FolderSnapshotTargetArgs>(
    () => ({ workspaceId, sourceDir, executionHostId, runtimeEnvironmentId, connectionId }),
    [connectionId, executionHostId, runtimeEnvironmentId, sourceDir, workspaceId]
  )

  const refreshDiff = useCallback(
    async (ensureIfMissing: boolean) => {
      const seq = ++requestSeqRef.current
      setLoading(true)
      setErrorMessage(null)
      try {
        if (ensureIfMissing) {
          const summary = await ensureFolderSnapshotBaseline(targetArgs)
          if (requestSeqRef.current !== seq) {
            return
          }
          if (!summary.available) {
            setStatusResult(emptyDiffResult(summary))
            return
          }
        }
        const diff = await getFolderSnapshotStatusDiff(targetArgs)
        if (requestSeqRef.current === seq) {
          setStatusResult(diff)
        }
      } catch (error) {
        if (requestSeqRef.current === seq) {
          setErrorMessage(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false)
        }
      }
    },
    [targetArgs]
  )

  useEffect(() => {
    void refreshDiff(true)
    return () => {
      requestSeqRef.current += 1
    }
  }, [refreshDiff])

  const handleCreateCheckpoint = useCallback(async () => {
    setBusyAction('checkpoint')
    try {
      const summary = await createFolderSnapshotCheckpoint(targetArgs)
      if (!summary.available) {
        toast.error(summary.unavailableMessage ?? t('pelago.folderSnapshot.unavailableTitle', '目录快照暂不可用'))
      } else {
        toast.success(t('pelago.folderSnapshot.checkpointSuccess', '已创建新的快照基线'))
      }
      await refreshDiff(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }, [refreshDiff, t, targetArgs])

  const handleRollback = useCallback(async () => {
    setBusyAction('rollback')
    try {
      const result = await rollbackFolderSnapshot(targetArgs)
      toast.success(
        t('pelago.folderSnapshot.rollbackSuccess', '已回滚到基线快照（恢复 {{restored}} 个，移除 {{removed}} 个）', {
          restored: result.restoredCount,
          removed: result.removedCount
        })
      )
      await refreshDiff(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }, [refreshDiff, t, targetArgs])

  const handleRestoreBackup = useCallback(async () => {
    setBusyAction('restore')
    try {
      const result = await rollbackFolderSnapshot({ ...targetArgs, restorePreRollbackBackup: true })
      toast.success(
        t('pelago.folderSnapshot.restoreBackupSuccess', '已恢复回滚前备份（恢复 {{restored}} 个文件）', {
          restored: result.restoredCount
        })
      )
      await refreshDiff(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }, [refreshDiff, t, targetArgs])

  const openEditorTab = useCallback(
    (entry: FolderSnapshotChangeEntry, mode: 'diff' | 'edit') => {
      if (!sourceDir || (mode === 'edit' && (entry.status === 'deleted' || entry.sensitive))) {
        return
      }
      useAppStore.getState().openFile(
        {
          filePath: joinPath(sourceDir, entry.path),
          relativePath: entry.path,
          worktreeId: workspaceId,
          runtimeEnvironmentId: runtimeEnvironmentId ?? undefined,
          language: detectLanguage(entry.path),
          mode,
          ...(mode === 'diff'
            ? { diffSource: entry.status === 'deleted' || entry.sensitive ? 'branch' : 'unstaged' }
            : {})
        },
        { preview: true }
      )
    },
    [runtimeEnvironmentId, sourceDir, workspaceId]
  )

  const toggleExpanded = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }, [])

  const summary = statusResult?.summary ?? null
  const changes = statusResult?.changes ?? []
  const isBusy = busyAction !== null
  const rollbackDisabledReason =
    !loading && !isBusy && summary?.available !== false && changes.length === 0
      ? t('pelago.ide.folderSnapshot.noChangesToRollbackTooltip', 'Workspace matches the snapshot baseline; there are no changes to roll back.')
      : undefined
  const rollbackButton = (
    <Button type="button" size="xs" variant="outline" disabled={loading || isBusy || summary?.available === false || changes.length === 0} onClick={() => void handleRollback()} className={rollbackDisabledReason ? 'w-full' : 'flex-1'}>
      {busyAction === 'rollback' ? <LoaderCircle className="size-3 animate-spin" /> : <RotateCcw className="size-3" />}
      <span>{t('pelago.folderSnapshot.rollback', '回滚到快照')}</span>
    </Button>
  )

  return (
    <div data-pelago-folder-snapshot-sc="" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-foreground">
            {workspaceName || t('pelago.folderSnapshot.title', '目录快照源码控制')}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
            <span>{t('pelago.folderSnapshot.nonGitBadge', '非 Git 目录快照')}</span>
            {summary?.available && summary.hasBaseline ? (
              <span className="tabular-nums">
                {t('pelago.folderSnapshot.baselineFiles', '· {{count}} 个基线文件', {
                  count: summary.fileCount
                })}
              </span>
            ) : null}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" size="icon-xs" variant="ghost" disabled={loading || isBusy} onClick={() => void refreshDiff(true)} aria-label={t('pelago.folderSnapshot.refresh', '刷新')}>
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('pelago.folderSnapshot.refresh', '刷新')}</TooltipContent>
        </Tooltip>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-muted/25 px-3 py-2">
        <Button type="button" size="xs" variant="secondary" disabled={loading || isBusy || summary?.available === false} onClick={() => void handleCreateCheckpoint()} className="flex-1">
          {busyAction === 'checkpoint' ? <LoaderCircle className="size-3 animate-spin" /> : <Camera className="size-3" />}
          <span>{t('pelago.folderSnapshot.createCheckpoint', '创建快照基线')}</span>
        </Button>
        {rollbackDisabledReason ? (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex flex-1 cursor-not-allowed" title={rollbackDisabledReason}>{rollbackButton}</span>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>{rollbackDisabledReason}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : rollbackButton}
        {summary?.hasPreRollbackBackup ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" size="xs" variant="ghost" disabled={loading || isBusy} onClick={() => void handleRestoreBackup()} aria-label={t('pelago.folderSnapshot.restoreBackup', '恢复回滚前备份')}>
                <History className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('pelago.folderSnapshot.restoreBackup', '恢复回滚前备份')}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      {statusResult && summary?.available ? (
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-2xs text-muted-foreground tabular-nums">
          <span>{t('pelago.folderSnapshot.changedTotal', '{{count}} 项变更', { count: statusResult.changedFileCount })}</span>
          {statusResult.addedCount > 0 ? <span className="text-[color:var(--git-decoration-added)]">+{statusResult.addedCount} {t('pelago.folderSnapshot.addedBadge', '新增')}</span> : null}
          {statusResult.modifiedCount > 0 ? <span className="text-[color:var(--git-decoration-modified)]">~{statusResult.modifiedCount} {t('pelago.folderSnapshot.modifiedBadge', '修改')}</span> : null}
          {statusResult.deletedCount > 0 ? <span className="text-[color:var(--git-decoration-deleted)]">-{statusResult.deletedCount} {t('pelago.folderSnapshot.deletedBadge', '删除')}</span> : null}
        </div>
      ) : null}

      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-2">
        {loading && !statusResult ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />
            <span>{t('pelago.folderSnapshot.loading', '正在扫描目录快照…')}</span>
          </div>
        ) : errorMessage ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            {errorMessage}
          </div>
        ) : summary && !summary.available ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <ShieldAlert className="size-3.5 shrink-0 text-primary" />
              <span>{t('pelago.folderSnapshot.unavailableTitle', '目录快照暂不可用')}</span>
            </div>
            <p className="leading-5">
              {summary.unavailableReason === 'remote_unserved'
                ? t('pelago.folderSnapshot.unavailableRemote', '当前远程连接未启用 Pelago 托管服务，暂不支持非 Git 目录快照对比与回滚。')
                : summary.unavailableReason === 'oversized'
                  ? t('pelago.folderSnapshot.unavailableOversized', '目录体积或文件数量超出安全上限，建议初始化 Git 仓库以获得完整源码控制能力。')
                  : t('pelago.folderSnapshot.unavailableMissing', '无法访问目标目录，请确认文件夹存在或运行时已连接。')}
            </p>
          </div>
        ) : changes.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-8 text-center text-xs text-muted-foreground">
            <span>{t('pelago.folderSnapshot.cleanTitle', '工作区与快照基线一致')}</span>
            <span className="text-2xs">
              {t('pelago.folderSnapshot.cleanHint', '修改或新增文件后可在此查看 Diff 并一键回滚。')}
            </span>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {changes.map((entry) => {
              const expanded = expandedPaths.has(entry.path)
              const lines = expanded && entry.diffHunk ? buildDiffLines(entry.path, entry.diffHunk) : []
              return (
                <li key={entry.path} className="overflow-hidden rounded-md border border-border/70 bg-card">
                  <div className="flex items-center gap-1 px-2 py-1.5 text-xs hover:bg-accent/50">
                    <button
                      type="button"
                      onClick={() => {
                        toggleExpanded(entry.path)
                        openEditorTab(entry, 'diff')
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                    >
                      {expanded ? <ChevronDown className="size-3 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3 shrink-0 text-muted-foreground" />}
                      <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-foreground" title={entry.path}>
                        {entry.path}
                      </span>
                    </button>
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                      {entry.addedLines > 0 ? `+${entry.addedLines}` : ''}
                      {entry.removedLines > 0 ? ` -${entry.removedLines}` : ''}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 px-1 font-mono text-2xs font-semibold',
                        entry.status === 'added' && 'text-[color:var(--git-decoration-added)]',
                        entry.status === 'modified' && 'text-[color:var(--git-decoration-modified)]',
                        entry.status === 'deleted' && 'text-[color:var(--git-decoration-deleted)]'
                      )}
                    >
                      {statusLetter(entry.status)}
                    </span>
                    {entry.status !== 'deleted' && !entry.sensitive ? (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        onClick={() => openEditorTab(entry, 'edit')}
                        aria-label={t('pelago.folderSnapshot.openFile', '在编辑器中打开')}
                      >
                        <ExternalLink className="size-3" />
                      </Button>
                    ) : null}
                  </div>
                  {expanded ? (
                    <div className="border-t border-border/70 bg-muted/20 px-2 py-1.5 font-mono text-2xs">
                      {entry.sensitive ? (
                        <div className="text-muted-foreground">{t('pelago.folderSnapshot.sensitiveMasked', '敏感文件差异已脱敏隐藏')}</div>
                      ) : entry.isBinary ? (
                        <div className="text-muted-foreground">{t('pelago.folderSnapshot.binaryFile', '二进制文件变更，无法预览文本差异')}</div>
                      ) : lines.length > 0 ? (
                        <div className="scrollbar-sleek max-h-56 overflow-auto whitespace-pre">
                          {lines.map((row) => (
                            <div
                              key={row.id}
                              className={cn(
                                'px-1 leading-4',
                                row.kind === 'add' && 'text-[color:var(--git-decoration-added)]',
                                row.kind === 'del' && 'text-[color:var(--git-decoration-deleted)]',
                                row.kind === 'meta' && 'text-muted-foreground'
                              )}
                            >
                              {row.text}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-muted-foreground">{t('pelago.folderSnapshot.noTextDiff', '无文本差异')}</div>
                      )}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
})
