// Unified Command Center Palette modal supporting File Search, '>' IDE Commands, and '@' / Ctrl+R Recent Workspaces.
import { useCallback, useDeferredValue, useMemo, useState } from 'react'
import { Check, Folder, FolderGit2, Pin, Terminal } from 'lucide-react'
import { FilePathCursorTooltip, splitTrailingSegment } from '@/components/file-actions/file-path-cursor-tooltip'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import { rankQuickOpenFilesWithHistory } from '@/components/file-actions/quick-open/quick-open-history-ranking'
import { parseQuickOpenInstallRgGuidance, QuickOpenInstallRgGuidance } from '@/components/file-actions/quick-open/quick-open-install-rg-guidance'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useQuickOpenHistory } from '@/lib/files/search/quick-open-file-history'
import { useModalReturnFocus } from '@/lib/pane-manager/pane-focus/useModalReturnFocus'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { isQuickOpenAbsolutePath, parseQuickOpenQueryTarget } from '../../../shared/quick-open/quick-open-query-target'
import {
  buildCommandCenterCommands,
  executeCommandCenterFileOpen,
  filterCommandCenterCommands,
  formatCommandCenterHostTag,
  parseCommandCenterQuery,
  useCommandCenterOpenGuard,
  type CommandCenterMode
} from './pelago-ide-command-center-data'
import { filterRecentWorkspaces, reopenRecentWorkspace, usePelagoRecentWorkspaces } from './pelago-recent-workspaces'
import { openLocalFolderWithOneStepPicker } from './PelagoIdeWelcomeHub'

export function PelagoCommandCenterPalette({
  open,
  initialQuery,
  isMac,
  onOpenChange
}: {
  open: boolean
  initialQuery: string
  isMac: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const activeWorktree = useActiveWorktree()
  const worktreePath = activeWorktree?.path ?? null

  const [query, setQuery] = useState(initialQuery)
  const [prevOpen, setPrevOpen] = useState(open)
  const [selectedValue, setSelectedValue] = useState('')
  const [openError, setOpenError] = useState<string | null>(null)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setQuery(initialQuery)
      setSelectedValue('')
      setOpenError(null)
    }
  }

  const deferredQuery = useDeferredValue(query)
  const parsedMode = useMemo(() => parseCommandCenterQuery(deferredQuery), [deferredQuery])
  const parsedFileTarget = useMemo(
    () => parseQuickOpenQueryTarget(parsedMode.search),
    [parsedMode.search]
  )
  const absoluteQuery =
    parsedMode.mode === 'files' && isQuickOpenAbsolutePath(parsedFileTarget.pathQuery)

  const { opening, invalidate, begin } = useCommandCenterOpenGuard(activeWorktreeId, open)
  const history = useQuickOpenHistory(activeWorktreeId, worktreePath)
  const fileListing = useRuntimeFileListForWorktree({
    enabled: open && parsedMode.mode === 'files' && Boolean(activeWorktreeId) && !absoluteQuery,
    worktreeId: activeWorktreeId,
    query: parsedFileTarget.pathQuery,
    recentPaths: history
  })

  const effectiveFileTarget = useMemo(
    () =>
      fileListing.files.includes(parsedMode.search.trim())
        ? { pathQuery: parsedMode.search.trim() }
        : parsedFileTarget,
    [fileListing.files, parsedFileTarget, parsedMode.search]
  )

  const filteredFiles = useMemo(() => {
    if (parsedMode.mode !== 'files' || !activeWorktreeId) {
      return []
    }
    if (absoluteQuery) {
      return [{ path: parsedFileTarget.pathQuery, score: 0 }]
    }
    return rankQuickOpenFilesWithHistory(effectiveFileTarget.pathQuery, fileListing.files, history)
  }, [
    absoluteQuery,
    activeWorktreeId,
    effectiveFileTarget.pathQuery,
    fileListing.files,
    history,
    parsedFileTarget.pathQuery,
    parsedMode.mode
  ])

  const allCommands = useMemo(
    () => buildCommandCenterCommands({ t, activeWorktreeId, isMac }),
    [activeWorktreeId, isMac, t]
  )
  const filteredCommands = useMemo(
    () =>
      parsedMode.mode === 'commands'
        ? filterCommandCenterCommands(allCommands, parsedMode.search)
        : [],
    [allCommands, parsedMode.mode, parsedMode.search]
  )

  const recentWorkspaces = usePelagoRecentWorkspaces()
  const filteredWorkspaces = useMemo(
    () =>
      parsedMode.mode === 'workspaces'
        ? filterRecentWorkspaces(recentWorkspaces, parsedMode.search)
        : [],
    [parsedMode.mode, parsedMode.search, recentWorkspaces]
  )

  const { captureReturnFocus, skipReturnFocus } = useModalReturnFocus(open)

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        invalidate()
      }
      onOpenChange(next)
    },
    [invalidate, onOpenChange]
  )

  const handleSelectFile = useCallback(
    (filePath: string) => {
      if (!activeWorktreeId || !worktreePath || opening) {
        return
      }
      setOpenError(null)
      void executeCommandCenterFileOpen({
        selectedPath: filePath,
        activeWorktreeId,
        worktreePath,
        effectiveTarget: effectiveFileTarget,
        rawQuery: parsedMode.search,
        begin,
        onSuccess: () => {
          skipReturnFocus()
          handleOpenChange(false)
        },
        onError: setOpenError
      })
    },
    [
      activeWorktreeId,
      begin,
      effectiveFileTarget,
      handleOpenChange,
      opening,
      parsedMode.search,
      skipReturnFocus,
      worktreePath
    ]
  )

  const switchModePrefix = (mode: CommandCenterMode): void => {
    invalidate()
    setSelectedValue('')
    setOpenError(null)
    if (mode === 'commands') {
      setQuery(parsedMode.mode === 'commands' ? query : `>${parsedMode.search}`)
    } else if (mode === 'workspaces') {
      setQuery(parsedMode.mode === 'workspaces' ? query : `@${parsedMode.search}`)
    } else {
      setQuery(parsedMode.search)
    }
  }

  const modeTabs: { id: CommandCenterMode; label: string; prefixHint: string }[] = [
    { id: 'files', label: t('pelago.commandCenter.tabFiles', 'Files'), prefixHint: '' },
    { id: 'commands', label: t('pelago.commandCenter.tabCommands', 'Commands'), prefixHint: '>' },
    { id: 'workspaces', label: t('pelago.commandCenter.tabWorkspaces', 'Workspaces'), prefixHint: '@' }
  ]

  const firstItemValue =
    parsedMode.mode === 'commands'
      ? (filteredCommands[0]?.id ?? '')
      : parsedMode.mode === 'workspaces'
        ? (filteredWorkspaces[0]?.key ?? '')
        : (filteredFiles[0]?.path ?? '')

  const activeItemValue = selectedValue || firstItemValue
  const rgGuidance =
    parsedMode.mode === 'files' && fileListing.loadError && !absoluteQuery
      ? parseQuickOpenInstallRgGuidance(fileListing.loadError)
      : null

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      shouldFilter={false}
      surface="palette"
      commandProps={{ value: activeItemValue, onValueChange: setSelectedValue }}
      onOpenAutoFocus={captureReturnFocus}
      onCloseAutoFocus={(e) => e.preventDefault()}
      title={t('pelago.commandCenter.title', 'Command Center')}
      description={t(
        'pelago.commandCenter.description',
        'Search workspace files, type > for commands, or @ for recent workspaces'
      )}
    >
      <CommandInput
        value={query}
        onValueChange={(value) => {
          invalidate()
          setQuery(value)
          setSelectedValue('')
          setOpenError(null)
        }}
        placeholder={t(
          'pelago.commandCenter.inputPlaceholder',
          'Search files, type > for commands, or @ for workspaces…'
        )}
      />

      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3 py-1.5">
        <div className="flex items-center gap-1" role="tablist" aria-label={t('pelago.commandCenter.modesAria', 'Command center modes')}>
          {modeTabs.map((tab) => {
            const active = parsedMode.mode === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-pelago-command-mode={tab.id}
                onClick={() => switchModePrefix(tab.id)}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                )}
              >
                {tab.prefixHint ? (
                  <span className="font-mono text-3xs opacity-75">{tab.prefixHint}</span>
                ) : null}
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>
        <span className="hidden text-3xs text-muted-foreground sm:inline">
          {isMac
            ? t('pelago.commandCenter.shortcutHintMac', '⌘P · ⌘⇧P · ⌃R')
            : t('pelago.commandCenter.shortcutHintWin', 'Ctrl+P · Ctrl+Shift+P · Ctrl+R')}
        </span>
      </div>

      <CommandList>
        {openError ? (
          <div role="alert" className="px-3 py-2 text-xs text-destructive">
            {openError}
          </div>
        ) : null}

        {parsedMode.mode === 'commands' ? (
          filteredCommands.length === 0 ? (
            <CommandEmpty>{t('pelago.commandCenter.noCommands', 'No matching commands.')}</CommandEmpty>
          ) : (
            filteredCommands.map((cmd) => (
              <CommandItem
                key={cmd.id}
                value={cmd.id}
                selection="palette"
                density="menu"
                onSelect={() => { skipReturnFocus(); handleOpenChange(false); void cmd.run() }}
              >
                <div className="flex w-full min-w-0 items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Terminal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate text-xs font-medium text-foreground">{cmd.label}</span>
                    <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 text-3xs text-muted-foreground">{cmd.category}</span>
                  </div>
                  {cmd.shortcut ? (
                    <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">{cmd.shortcut}</span>
                  ) : null}
                </div>
              </CommandItem>
            ))
          )
        ) : parsedMode.mode === 'workspaces' ? (
          filteredWorkspaces.length === 0 ? (
            <CommandEmpty>{t('pelago.commandCenter.noWorkspaces', 'No matching recent workspaces.')}</CommandEmpty>
          ) : (
            filteredWorkspaces.map((entry) => {
              const isCurrent = entry.id === activeWorktreeId && (!activeExecutionHostId || entry.hostId === activeExecutionHostId)
              const envBadge = formatCommandCenterHostTag(entry.hostKind, entry.hostLabel, t)
              const kindBadge = entry.kind === 'git' ? t('pelago.welcomeHub.kindGit', 'Git') : t('pelago.welcomeHub.kindFolder', 'Folder')
              return (
                <CommandItem
                  key={entry.key}
                  value={entry.key}
                  selection="palette"
                  density="menu"
                  onSelect={() => { skipReturnFocus(); handleOpenChange(false); reopenRecentWorkspace(entry) }}
                >
                  <div className="flex w-full min-w-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {entry.kind === 'git' ? <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                      <span className="truncate text-xs font-medium text-foreground">{entry.name}</span>
                      {entry.branch ? <span className="max-w-28 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">{entry.branch}</span> : null}
                      <span className="hidden min-w-0 truncate text-3xs text-muted-foreground sm:inline">{entry.path}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className={cn('rounded border px-1.5 py-0.5 text-3xs', entry.hostKind === 'local' ? 'border-border/80 bg-muted/60 text-muted-foreground' : 'border-primary/30 bg-primary/10 text-primary')}>{envBadge}</span>
                      <span className="rounded border border-border/70 bg-background px-1.5 py-0.5 text-3xs text-muted-foreground">{kindBadge}</span>
                      {entry.pinned ? <Pin className="size-3 shrink-0 text-primary" aria-hidden /> : null}
                      {isCurrent ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
                    </div>
                  </div>
                </CommandItem>
              )
            })
          )
        ) : !activeWorktreeId ? (
          <div
            data-pelago-command-no-workspace-hint=""
            className="flex flex-col items-center gap-3 px-4 py-6 text-center"
          >
            <p className="text-xs text-muted-foreground">
              {t(
                'pelago.ide.commandCenter.noWorkspaceFilesHint',
                'Open a project or folder first to search files (or type > to run commands).'
              )}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-pelago-command-open-folder=""
                onClick={() => {
                  skipReturnFocus()
                  handleOpenChange(false)
                  void openLocalFolderWithOneStepPicker()
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Folder className="size-3.5 text-primary" aria-hidden />
                <span>{t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder')}</span>
              </button>
              <button
                type="button"
                data-pelago-command-switch-commands=""
                onClick={() => switchModePrefix('commands')}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Terminal className="size-3.5" aria-hidden />
                <span>{t('pelago.commandCenter.tabCommands', 'Commands')} (&gt;)</span>
              </button>
              {recentWorkspaces.length > 0 ? (
                <button
                  type="button"
                  data-pelago-command-switch-workspaces=""
                  onClick={() => switchModePrefix('workspaces')}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <FolderGit2 className="size-3.5" aria-hidden />
                  <span>{t('pelago.commandCenter.tabWorkspaces', 'Workspaces')} (@)</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : fileListing.loading && !absoluteQuery ? (
          <div className="py-6 text-center text-xs text-muted-foreground">{t('auto.components.QuickOpen.722a21e1a8', 'Loading files...')}</div>
        ) : rgGuidance ? (
          <QuickOpenInstallRgGuidance reason={rgGuidance.reason} command={rgGuidance.command} guidance={rgGuidance.guidance} />
        ) : fileListing.loadError && !absoluteQuery ? (
          <div className="px-4 py-6 text-center text-xs whitespace-pre-wrap text-muted-foreground">{fileListing.loadError}</div>
        ) : filteredFiles.length === 0 ? (
          <CommandEmpty>{t('auto.components.QuickOpen.74e2e1b3e4', 'No matching files.')}</CommandEmpty>
        ) : (
          filteredFiles.map((item) => {
            const { directory, filename } = splitTrailingSegment(item.path)
            return (
              <CommandItem key={item.path} value={item.path} selection="palette" density="menu" disabled={opening} onSelect={() => handleSelectFile(item.path)}>
                <FilePathCursorTooltip path={item.path}>
                  <div className="flex w-full min-w-0 items-center gap-2">
                    <FileTypeIcon filePath={item.path} className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="max-w-full shrink-0 truncate text-xs text-foreground">{filename}</span>
                    {directory ? <span className="min-w-0 truncate text-2xs text-muted-foreground">{directory}</span> : null}
                  </div>
                </FilePathCursorTooltip>
              </CommandItem>
            )
          })
        )}
      </CommandList>
    </CommandDialog>
  )
}
