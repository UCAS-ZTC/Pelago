// Dedicated Center-Top Code Editor Stage with accessible file tab bar, real syntax-highlighted EditorPanel, and smart entry-file auto-open.
import { Suspense, useMemo, useRef, useState } from 'react'
import { FileCode2, FileDiff, FilePlus2, FolderOpen, TerminalSquare, X } from 'lucide-react'
import { usePelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { supportsLinuxTilingWindowMode } from '@/app-shell/chrome/app-window-chrome'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { requestEditorFileClose } from '@/components/editor/autosave/editor-autosave'
import { getEditorDisplayLabel } from '@/components/editor/panel/header/editor-labels'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { basename } from '@/lib/path'
import { useAppStore } from '@/store/index'
import { setPelagoIdeBottomTab } from './pelago-ide-layout-store'
import { PelagoIdeNewFileBar } from './PelagoIdeNewFileBar'
import { useAutoOpenIdeEntryFile } from './use-pelago-ide-auto-open-file'

const EditorPanel = lazy(() => import('@/components/editor/EditorPanel'))

export function PelagoIdeEditorStage({
  worktreeId,
  hostIdOverride = null,
  hidden = false
}: {
  worktreeId: string | null
  hostIdOverride?: string | null
  hidden?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const experienceMode = usePelagoExperienceMode()
  const isFullScreen = useAppStore((s) => s.isFullScreen)
  const linuxTilingWindowMode = useAppStore(
    (s) => supportsLinuxTilingWindowMode && s.settings?.linuxTilingWindowMode === true
  )
  const isZen = experienceMode === 'zen'
  const isWebClient = isPairedWebClientWindow()
  const isMac = isMacUserAgent()
  const needsZenWindowControlsInset = isZen && !isMac && !isWebClient
  const needsZenMacTrafficLightsInset = isZen && isMac && !isFullScreen && !isWebClient
  const enableZenWindowDrag = isZen && !isWebClient && !linuxTilingWindowMode
  const tabBarStyle: React.CSSProperties | undefined =
    needsZenWindowControlsInset || needsZenMacTrafficLightsInset
      ? {
          ...(needsZenWindowControlsInset
            ? { paddingRight: 'var(--window-controls-width, 0px)' }
            : {}),
          ...(needsZenMacTrafficLightsInset
            ? { paddingLeft: 'calc(80px / var(--ui-zoom-factor, 1))' }
            : {})
        }
      : undefined
  const quickOpenShortcut = useShortcutLabel('worktree.quickOpen')
  const [newFileOpen, setNewFileOpen] = useState(false)
  const openFiles = useAppStore((s) => s.openFiles)
  const storeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const activeExecutionHostId = hostIdOverride ?? storeExecutionHostId
  const activeFileId = useAppStore((s) =>
    worktreeId ? (s.activeFileIdByWorktree[worktreeId] ?? null) : s.activeFileId
  )
  const setActiveFile = useAppStore((s) => s.setActiveFile)
  const makePreviewFilePermanent = useAppStore((s) => s.makePreviewFilePermanent)
  const tabButtonRefs = useRef<(HTMLButtonElement | null)[]>([])

  const worktreeFiles = useMemo(
    () =>
      worktreeId
        ? openFiles.filter((file) => {
            if (file.worktreeId !== worktreeId) {
              return false
            }
            const fileHost = file.operationProvenance?.generation.route.executionHostId
            return !activeExecutionHostId || !fileHost || fileHost === activeExecutionHostId
          })
        : [],
    [activeExecutionHostId, openFiles, worktreeId]
  )
  const activeFile =
    worktreeFiles.find((file) => file.id === activeFileId) ?? worktreeFiles[0] ?? null

  useAutoOpenIdeEntryFile(worktreeId, worktreeFiles.length, !hidden)

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const count = worktreeFiles.length
    if (count === 0) {
      return
    }
    let nextIndex = -1
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = count - 1
    }
    if (nextIndex !== -1) {
      event.preventDefault()
      const target = worktreeFiles[nextIndex]
      if (target) {
        setActiveFile(target.id, worktreeId ?? undefined)
        tabButtonRefs.current[nextIndex]?.focus()
      }
    }
  }

  return (
    <section
      data-pelago-ide-editor-stage=""
      aria-label={t('pelago.ide.editorStageAria', 'Code editor')}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
        hidden && 'hidden'
      )}
    >
      <div
        data-pelago-ide-editor-tabs=""
        className={cn(
          'flex h-9 min-h-9 shrink-0 items-center justify-between border-b border-border bg-sidebar/55 select-none',
          enableZenWindowDrag && '[-webkit-app-region:drag]'
        )}
        style={tabBarStyle}
      >
        <div
          role="tablist"
          aria-label={t('pelago.ide.openFileTabsAria', 'Open code files')}
          className="scrollbar-none flex h-full min-w-0 flex-1 items-stretch overflow-x-auto"
        >
          {worktreeFiles.map((file, index) => {
            const isSelected = activeFile?.id === file.id
            const isSyntheticTab =
              file.mode === 'conflict-review' ||
              file.mode === 'git-graph' ||
              file.mode === 'check-details' ||
              (file.mode === 'diff' &&
                (file.diffSource === 'combined-all' ||
                  file.diffSource === 'combined-uncommitted' ||
                  file.diffSource === 'combined-branch' ||
                  file.diffSource === 'combined-commit' ||
                  file.relativePath === 'All Changes'))
            const label =
              file.mode === 'diff' && !file.diffSource && file.relativePath === 'All Changes'
                ? t('auto.components.editor.editorLabels.allChanges', 'All Changes')
                : getEditorDisplayLabel(file, 'fileName', t) ||
                  basename(file.relativePath) ||
                  file.relativePath
            const isDiff = file.mode === 'diff'
            return (
              <div
                key={file.id}
                data-pelago-ide-file-tab={file.relativePath}
                data-pelago-nodrag=""
                className={cn(
                  'group relative flex h-full max-w-52 shrink-0 items-center border-r border-border/70 pr-1.5 transition-colors [-webkit-app-region:no-drag]',
                  isSelected
                    ? 'bg-background text-foreground before:absolute before:top-0 before:right-0 before:left-0 before:h-0.5 before:bg-primary'
                    : 'text-muted-foreground hover:bg-background/50 hover:text-foreground'
                )}
              >
                <button
                  ref={(node) => {
                    tabButtonRefs.current[index] = node
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => setActiveFile(file.id, worktreeId ?? undefined)}
                  onDoubleClick={() => {
                    if (file.isPreview) {
                      makePreviewFilePermanent(file.id)
                    }
                  }}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className={cn(
                    'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pl-3 pr-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    isSelected && 'font-medium',
                    file.isPreview && 'italic'
                  )}
                >
                  {isDiff ? (
                    <FileDiff className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : (
                    <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="truncate" title={isSyntheticTab ? label : file.relativePath}>
                    {label}
                  </span>
                  {file.isDirty ? (
                    <span
                      aria-label={t('pelago.ide.unsavedChanges', 'Unsaved changes')}
                      className="size-1.5 shrink-0 rounded-full bg-primary"
                    />
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={t('pelago.ide.closeFileTab', 'Close {{name}}', { name: label })}
                  onClick={() => requestEditorFileClose(file.id)}
                  className={cn(
                    'inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-accent hover:text-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-80'
                  )}
                >
                  <X className="size-3" aria-hidden />
                </button>
              </div>
            )
          })}
        </div>

        <div
          data-pelago-nodrag=""
          className="flex shrink-0 items-center gap-0.5 px-2 [-webkit-app-region:no-drag]"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('pelago.ide.newFile', 'New file')}
                aria-expanded={newFileOpen}
                disabled={!worktreeId}
                onClick={() => {
                  if (worktreeId) {
                    setNewFileOpen((open) => !open)
                  }
                }}
              >
                <FilePlus2 className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('pelago.ide.newFile', 'New file')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {newFileOpen && worktreeId ? (
        <PelagoIdeNewFileBar
          key={worktreeId}
          worktreeId={worktreeId}
          hostIdOverride={hostIdOverride}
          onCreateMarkdownNote={() => {
            const s = useAppStore.getState()
            const gid =
              s.activeGroupIdByWorktree[worktreeId] ??
              s.groupsByWorktree[worktreeId]?.[0]?.id ??
              worktreeId
            void s.openNewMarkdownInActiveWorkspace(gid)
          }}
          onClose={() => setNewFileOpen(false)}
        />
      ) : null}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {activeFile ? (
          <RecoverableRenderErrorBoundary
            boundaryId="ide.editor"
            surface="sidebar"
            compact
            resetKey={activeFile.id}
          >
            <Suspense fallback={null}>
              <EditorPanel
                activeFileId={activeFile.id}
                activeViewStateId={activeFile.id}
                isVisible={!hidden}
                isCmdSaveOwner={!hidden}
              />
            </Suspense>
          </RecoverableRenderErrorBoundary>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-muted/40 text-muted-foreground">
              <FileCode2 className="size-5" aria-hidden />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {t('pelago.ide.emptyEditorTitle', 'Select a file to start coding')}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  'pelago.ide.emptyEditorDesc',
                  'Pick any file from the Explorer on the left, press {{shortcut}} to jump, or ask the AI Agent on the right.',
                  { shortcut: quickOpenShortcut || 'Ctrl+P' }
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => useAppStore.getState().openModal('quick-open')}
              >
                <FolderOpen className="size-3.5" aria-hidden />
                <span>{t('pelago.ide.quickOpenFile', 'Quick Open File')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setPelagoIdeBottomTab('terminal')}
              >
                <TerminalSquare className="size-3.5" aria-hidden />
                <span>{t('pelago.ide.tabTerminal', 'Terminal')}</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
