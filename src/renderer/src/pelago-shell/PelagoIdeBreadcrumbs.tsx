// Interactive segmented breadcrumbs (Workspace > dir > subdir > filename) with readDir sibling jump & file actions.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink, Folder, FolderOpen, Loader2, Pencil } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { readFileExplorerDirectory } from '@/components/right-sidebar/file-explorer/tree/file-explorer-directory-listing'
import { getEditorDisplayLabel } from '@/components/editor/panel/header/editor-labels'
import { useEditorHeaderFileRename } from '@/components/editor/panel/header/editor-header-file-rename'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LocalOnlyMenuHint } from '@/components/ui/local-only-menu-hint'
import { useTranslate } from '@/i18n/use-translate'
import { formatClipboardFilePath } from '@/lib/clipboard/clipboard-file-path'
import { cn } from '@/lib/class-names'
import { isRevealOrEditorOpenBlocked } from '@/lib/files/os-open/local-path-open-guard'
import { getOpenFileRevealOwner, getRevealInFileManagerLabel, revealInFileManager } from '@/lib/files/os-open/reveal-in-file-manager'
import { basename, getRelativePathInsideRoot, joinPath } from '@/lib/path'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { resolveReviewRepository } from '@/lib/source-control/review/review-owner'
import { useAppStore } from '@/store/index'
import { isVirtualEditorFile } from '@/store/slices/editor/tabs/editor-tab-content-type'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import type { DirEntry } from '../../../shared/file-listing/directory-entry'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { PelagoIdeSplitPane } from './pelago-ide-split-store'

type DirMenuState = {
  ownerKey: string
  segmentIndex: number
  rootDirPath: string
  browsedDirPath: string
  activeChildName: string | null
  entries: DirEntry[]
  loading: boolean
  error: string | null
}

async function fetchBreadcrumbDirEntries(worktreeId: string, worktreePath: string | null, dirPath: string) {
  try {
    const listing = await readFileExplorerDirectory(worktreeId, worktreePath, dirPath)
    return { entries: listing.entries, error: null }
  } catch (err) {
    return { entries: [] as DirEntry[], error: err instanceof Error ? err.message : 'Failed to list directory' }
  }
}

const isSyntheticOrCombinedFile = (file: OpenFile): boolean =>
  isVirtualEditorFile(file) ||
  (file.mode === 'diff' &&
    (file.diffSource === 'combined-all' ||
      file.diffSource === 'combined-uncommitted' ||
      file.diffSource === 'combined-branch' ||
      file.diffSource === 'combined-commit' ||
      file.relativePath === 'All Changes'))

function BreadcrumbDirSegment({
  segmentIndex,
  label,
  dirPath,
  activeChildName,
  isWorkspaceRoot,
  workspaceName,
  dirMenu,
  onToggleMenu,
  onDrillDown,
  onSelectEntry
}: {
  segmentIndex: number
  label: string
  dirPath: string | null
  activeChildName: string | null
  isWorkspaceRoot: boolean
  workspaceName: string
  dirMenu: DirMenuState | null
  onToggleMenu: (open: boolean, segmentIndex: number, dirPath: string | null, activeChild: string | null) => void
  onDrillDown: (segmentIndex: number, rootDir: string, nextDir: string) => void
  onSelectEntry: (entry: DirEntry, currentDir: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const isOpen = dirMenu?.segmentIndex === segmentIndex
  const canBrowse = Boolean(dirPath)
  const browsedDir = isOpen ? dirMenu.browsedDirPath : dirPath
  const isDrilledIn = isOpen && browsedDir !== dirMenu.rootDirPath
  const parentOfBrowsed =
    isDrilledIn && browsedDir
      ? browsedDir.slice(0, Math.max(browsedDir.lastIndexOf('/'), browsedDir.lastIndexOf('\\'))) || dirMenu.rootDirPath
      : null

  return (
    <DropdownMenu open={isOpen} onOpenChange={(open) => onToggleMenu(open, segmentIndex, dirPath, activeChildName)} modal={false}>
      <DropdownMenuTrigger asChild disabled={!canBrowse}>
        <button
          type="button"
          data-pelago-breadcrumb-segment={isWorkspaceRoot ? 'workspace' : label}
          className={cn(
            'inline-flex h-5 max-w-44 shrink-0 items-center gap-1 rounded px-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            canBrowse ? 'cursor-pointer text-muted-foreground hover:bg-accent/70 hover:text-foreground' : 'cursor-default text-muted-foreground',
            isOpen && 'bg-accent text-foreground'
          )}
        >
          {isWorkspaceRoot ? <FolderOpen className="size-3 shrink-0 text-muted-foreground" aria-hidden /> : null}
          <span className="truncate">{label}</span>
        </button>
      </DropdownMenuTrigger>
      {canBrowse && dirPath ? (
        <DropdownMenuContent align="start" sideOffset={4} className="min-w-52 max-w-72">
          <div className="scrollbar-sleek max-h-72 overflow-y-auto">
          {isDrilledIn && parentOfBrowsed ? (
            <>
              <DropdownMenuItem onSelect={(e) => { e.preventDefault(); onDrillDown(segmentIndex, dirMenu.rootDirPath, parentOfBrowsed) }}>
                <ArrowLeft className="size-3.5 text-muted-foreground" aria-hidden />
                <span className="truncate">{t('pelago.ide.breadcrumbs.backToParent', 'Back to {{name}}', { name: basename(parentOfBrowsed) || workspaceName })}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          {dirMenu?.loading ? (
            <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              <span>{t('pelago.ide.breadcrumbs.loading', 'Loading…')}</span>
            </div>
          ) : dirMenu?.error ? (
            <div className="px-2 py-1.5 text-xs text-destructive">{t('pelago.ide.breadcrumbs.loadFailed', 'Failed to list folder')}</div>
          ) : dirMenu && dirMenu.entries.length === 0 ? (
            <div className="px-2 py-1.5 text-xs text-muted-foreground">{t('pelago.ide.breadcrumbs.emptyDir', 'Empty folder')}</div>
          ) : (
            dirMenu?.entries.map((entry) => {
              const isActiveChild = dirMenu.browsedDirPath === dirMenu.rootDirPath && dirMenu.activeChildName === entry.name
              return (
                <DropdownMenuItem
                  key={entry.name}
                  onSelect={(event) => {
                    if (entry.isDirectory) {
                      event.preventDefault()
                    }
                    onSelectEntry(entry, dirMenu.browsedDirPath)
                  }}
                >
                  <span className={cn('flex min-w-0 flex-1 items-center gap-2', isActiveChild && 'font-medium text-foreground')}>
                    {entry.isDirectory ? (
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    ) : (
                      <FileTypeIcon filePath={joinPath(dirMenu.browsedDirPath, entry.name)} className="size-3.5 shrink-0" />
                    )}
                    <span className="flex-1 truncate">{entry.name}</span>
                    {entry.isDirectory ? <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                      : isActiveChild ? <Check className="size-3 shrink-0 text-primary" aria-hidden /> : null}
                  </span>
                </DropdownMenuItem>
              )
            })
          )}
          </div>
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  )
}

export function PelagoIdeBreadcrumbs({
  worktreeId,
  hostIdOverride = null,
  activeFile,
  pane,
  onSelectFile,
  actionsSlotRef
}: {
  worktreeId: string
  hostIdOverride?: string | null
  activeFile: OpenFile
  pane: PelagoIdeSplitPane
  onSelectFile?: (fileId: string, pane: PelagoIdeSplitPane) => void
  actionsSlotRef?: React.Ref<HTMLDivElement>
}): React.JSX.Element {
  const t = useTranslate()
  const parsedHostId = parseExecutionHostId(hostIdOverride)?.id
  const worktree = useWorktreeById(worktreeId, parsedHostId)
  const repo = useAppStore((s) => (worktree ? resolveReviewRepository(s.repos, worktree) : null))
  const revealOwner = useAppStore((s) => getOpenFileRevealOwner(s, activeFile))
  const revealBlocked = isRevealOrEditorOpenBlocked(revealOwner)
  const { canRename, currentFileName, isRenaming, renameInputRef, openRenameInput, commitRename, cancelRename } =
    useEditorHeaderFileRename(activeFile)

  const ownerKey = `${worktreeId}:${activeFile.id}`
  const [dirMenuState, setDirMenuState] = useState<DirMenuState | null>(null)
  const [tailMenuOwnerKey, setTailMenuOwnerKey] = useState<string | null>(null)
  const [copiedFeedback, setCopiedFeedback] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const dirRequestIdRef = useRef(0)
  const skipMenuFocusRestoreRef = useRef(false)

  const dirMenu = dirMenuState?.ownerKey === ownerKey ? dirMenuState : null
  const tailMenuOpen = tailMenuOwnerKey === ownerKey

  useEffect(() => () => { if (copyTimerRef.current !== null) { window.clearTimeout(copyTimerRef.current) } }, [])

  const worktreePath = worktree?.path ?? null
  const workspaceName =
    repo?.displayName || worktree?.displayName || (worktreePath ? basename(worktreePath) : '') ||
    t('pelago.ide.breadcrumbs.workspace', 'Workspace')
  const isVirtualOrCombined = isSyntheticOrCombinedFile(activeFile)
  const relInsideRoot = worktreePath ? getRelativePathInsideRoot(activeFile.filePath, worktreePath) : null
  const isOutsideWorktree = !isVirtualOrCombined && Boolean(worktreePath) && relInsideRoot === null
  const normalizedRel = (relInsideRoot ?? activeFile.relativePath).replaceAll('\\', '/').replace(/^\/+/, '')
  const segments = useMemo(
    () => (isVirtualOrCombined || isOutsideWorktree || !normalizedRel ? [] : normalizedRel.split('/').filter(Boolean)),
    [isOutsideWorktree, isVirtualOrCombined, normalizedRel]
  )
  const dirSegments = segments.length > 1 ? segments.slice(0, -1) : []
  const tailLabel = isVirtualOrCombined
    ? getEditorDisplayLabel(activeFile, 'fileName', t) || activeFile.relativePath
    : (segments.at(-1) ?? basename(activeFile.filePath) ?? activeFile.relativePath)

  const loadDir = useCallback(
    (segmentIndex: number, rootDirPath: string, browsedDirPath: string, activeChildName: string | null) => {
      const reqId = ++dirRequestIdRef.current
      setDirMenuState({ ownerKey, segmentIndex, rootDirPath, browsedDirPath, activeChildName, entries: [], loading: true, error: null })
      void fetchBreadcrumbDirEntries(worktreeId, worktreePath, browsedDirPath).then((res) => {
        if (dirRequestIdRef.current !== reqId) {
          return
        }
        setDirMenuState((cur) =>
          cur && cur.ownerKey === ownerKey && cur.segmentIndex === segmentIndex && cur.browsedDirPath === browsedDirPath
            ? { ...cur, entries: res.entries, loading: false, error: res.error }
            : cur
        )
      })
    },
    [ownerKey, worktreeId, worktreePath]
  )

  const handleToggleMenu = useCallback(
    (open: boolean, segmentIndex: number, dirPath: string | null, activeChild: string | null) => {
      if (open && dirPath) {
        loadDir(segmentIndex, dirPath, dirPath, activeChild)
      } else if (!open) {
        dirRequestIdRef.current += 1
        setDirMenuState((cur) => (cur?.ownerKey === ownerKey && cur.segmentIndex === segmentIndex ? null : cur))
      }
    },
    [loadDir, ownerKey]
  )

  const handleSelectEntry = useCallback(
    (entry: DirEntry, currentDirPath: string) => {
      if (entry.isDirectory) {
        if (dirMenu) {
          loadDir(dirMenu.segmentIndex, dirMenu.rootDirPath, joinPath(currentDirPath, entry.name), null)
        }
        return
      }
      const nextFilePath = joinPath(currentDirPath, entry.name)
      const nextRelPath = getRelativePathInsideRoot(nextFilePath, worktreePath) ?? entry.name
      const fileId = useAppStore.getState().openFile(
        {
          filePath: nextFilePath,
          relativePath: nextRelPath,
          worktreeId,
          runtimeEnvironmentId: activeFile.runtimeEnvironmentId,
          language: detectLanguage(nextRelPath),
          mode: 'edit'
        },
        { preview: false, focusEditor: true, suppressActiveRuntimeFallback: activeFile.runtimeEnvironmentId === null }
      )
      setDirMenuState(null)
      onSelectFile?.(fileId, pane)
    },
    [activeFile.runtimeEnvironmentId, dirMenu, loadDir, onSelectFile, pane, worktreeId, worktreePath]
  )

  const showCopied = useCallback(() => {
    setCopiedFeedback(true)
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = window.setTimeout(() => { copyTimerRef.current = null; setCopiedFeedback(false) }, 1500)
  }, [])

  return (
    <nav
      data-pelago-ide-breadcrumbs={pane}
      aria-label={t('pelago.ide.breadcrumbs.aria', 'File path breadcrumbs')}
      className="flex h-7 min-h-7 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-[var(--editor-surface)] px-2.5 select-none"
    >
      <div className="scrollbar-none flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
      <BreadcrumbDirSegment
        segmentIndex={0}
        label={workspaceName}
        dirPath={worktreePath}
        activeChildName={dirSegments[0] ?? (segments.length === 1 ? tailLabel : null)}
        isWorkspaceRoot
        workspaceName={workspaceName}
        dirMenu={dirMenu}
        onToggleMenu={handleToggleMenu}
        onDrillDown={(segIdx, rootDir, nextDir) => loadDir(segIdx, rootDir, nextDir, null)}
        onSelectEntry={handleSelectEntry}
      />
      {dirSegments.map((segment, index) => {
        const dirRel = dirSegments.slice(0, index + 1).join('/')
        const dirAbs = worktreePath ? joinPath(worktreePath, dirRel) : null
        const nextChild = index + 1 < dirSegments.length ? dirSegments[index + 1] : tailLabel
        return (
          <span key={dirRel} className="inline-flex shrink-0 items-center gap-0.5">
            <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
            <BreadcrumbDirSegment
              segmentIndex={index + 1}
              label={segment}
              dirPath={dirAbs}
              activeChildName={nextChild ?? null}
              isWorkspaceRoot={false}
              workspaceName={workspaceName}
              dirMenu={dirMenu}
              onToggleMenu={handleToggleMenu}
              onDrillDown={(segIdx, rootDir, nextDir) => loadDir(segIdx, rootDir, nextDir, null)}
              onSelectEntry={handleSelectEntry}
            />
          </span>
        )
      })}
      <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
      {isRenaming ? (
        <ImeInput
          ref={renameInputRef}
          data-pelago-breadcrumb-rename-input=""
          aria-label={t('auto.components.editor.EditorPanelHeader.1bb1e226ec', 'Rename file {{value0}}', { value0: currentFileName })}
          defaultValue={currentFileName}
          className="h-5 min-w-32 max-w-64 rounded border border-ring bg-input/60 px-1.5 font-mono text-[11px] text-foreground outline-none"
          spellCheck={false}
          onKeyDown={(event) => {
            if (isImeCompositionKeyDown(event)) { return }
            if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commitRename() }
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelRename() }
          }}
          onBlur={commitRename}
        />
      ) : (
        <DropdownMenu open={tailMenuOpen} onOpenChange={(open) => setTailMenuOwnerKey(open ? ownerKey : null)} modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-pelago-breadcrumb-segment="tail"
              title={activeFile.filePath}
              className={cn(
                'inline-flex h-5 max-w-56 shrink-0 cursor-pointer items-center gap-1 rounded px-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                tailMenuOpen && 'bg-accent'
              )}
            >
              {!isVirtualOrCombined ? <FileTypeIcon filePath={activeFile.filePath} className="size-3.5 shrink-0" /> : null}
              <span className="truncate">{tailLabel}</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={4}
            className="min-w-48"
            onCloseAutoFocus={(event) => {
              if (!skipMenuFocusRestoreRef.current) { return }
              skipMenuFocusRestoreRef.current = false
              event.preventDefault()
            }}
          >
            <DropdownMenuLabel>
              <span className="block max-w-56 truncate font-mono text-[11px] font-normal text-muted-foreground">{activeFile.relativePath}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!canRename} onSelect={() => { skipMenuFocusRestoreRef.current = true; openRenameInput() }}>
              <Pencil className="size-3.5" aria-hidden />
              <span>{t('pelago.ide.breadcrumbs.rename', 'Rename')}</span>
            </DropdownMenuItem>
            {!isVirtualOrCombined ? (
              <>
                <DropdownMenuItem onSelect={() => void window.api.ui.writeClipboardText(activeFile.relativePath).then(showCopied)}>
                  <Copy className="size-3.5" aria-hidden />
                  <span>{t('pelago.ide.breadcrumbs.copyRelativePath', 'Copy Relative Path')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void window.api.ui.writeClipboardText(formatClipboardFilePath(activeFile.filePath, revealOwner)).then(showCopied)}
                >
                  <Copy className="size-3.5" aria-hidden />
                  <span>{t('pelago.ide.breadcrumbs.copyPath', 'Copy Path')}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={revealBlocked} onSelect={() => void revealInFileManager(activeFile.filePath, revealOwner)}>
                  <ExternalLink className="size-3.5" aria-hidden />
                  <span>{getRevealInFileManagerLabel(t)}</span>
                  {revealBlocked ? <LocalOnlyMenuHint /> : null}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {copiedFeedback ? (
        <span aria-live="polite" className="ml-1.5 inline-flex shrink-0 items-center gap-0.5 text-[10px] text-primary">
          <Check className="size-2.5" aria-hidden />
          <span>{t('pelago.ide.breadcrumbs.copied', 'Copied')}</span>
        </span>
      ) : null}
      </div>
      <div
        ref={actionsSlotRef}
        data-pelago-ide-breadcrumb-actions={pane}
        className="flex shrink-0 items-center gap-1"
      />
    </nav>
  )
}
