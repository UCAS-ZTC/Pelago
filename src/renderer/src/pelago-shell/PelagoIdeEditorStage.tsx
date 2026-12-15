// Dedicated Center-Top Code Editor Stage with accessible file tab bar, real syntax-highlighted EditorPanel, and smart entry-file auto-open.
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { FileCode2, FileDiff, FilePlus2, FolderOpen, TerminalSquare, X } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { requestEditorFileClose } from '@/components/editor/autosave/editor-autosave'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { readFileExplorerDirectory } from '@/components/right-sidebar/file-explorer/tree/file-explorer-directory-listing'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { basename, joinPath } from '@/lib/path'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import { setPelagoIdeBottomTab } from './pelago-ide-layout-store'
import { PelagoIdeNewFileBar } from './PelagoIdeNewFileBar'

const EditorPanel = lazy(() => import('@/components/editor/EditorPanel'))

const PREFERRED_ENTRY_FILENAMES = new Set([
  'package.json',
  'readme.md',
  'index.ts',
  'index.tsx',
  'main.ts',
  'app.tsx',
  'main.py',
  'pyproject.toml',
  'cargo.toml',
  'go.mod'
])

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.ttf',
  '.woff',
  '.woff2',
  '.mp4',
  '.mp3'
])

function isReadableTextName(name: string): boolean {
  if (!name || name.startsWith('.')) {
    return false
  }
  const dot = name.lastIndexOf('.')
  if (dot === -1) {
    return true
  }
  return !BINARY_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

function useAutoOpenIdeEntryFile(
  worktreeId: string | null,
  openFileCount: number,
  enabled: boolean
): void {
  const activeWorktree = useActiveWorktree()
  const attemptedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (!enabled || !worktreeId || openFileCount > 0 || attemptedRef.current.has(worktreeId)) {
      return
    }
    const worktreePath = activeWorktree?.id === worktreeId ? activeWorktree.path : null
    if (!worktreePath) {
      return
    }
    let cancelled = false

    const openWithOwner = (rel: string): void => {
      const state = useAppStore.getState()
      const runtimeEnvironmentId = runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId)
      state.openFile(
        {
          filePath: joinPath(worktreePath, rel),
          relativePath: rel,
          worktreeId,
          runtimeEnvironmentId: runtimeEnvironmentId ?? undefined,
          language: detectLanguage(rel),
          mode: 'edit'
        },
        {
          preview: false,
          suppressActiveRuntimeFallback: runtimeEnvironmentId === null
        }
      )
    }

    const pickAndOpen = async (): Promise<void> => {
      const state = useAppStore.getState()
      const gitModified = (state.gitStatusByWorktree[worktreeId] ?? []).find(
        (entry) => entry.status !== 'deleted' && isReadableTextName(basename(entry.path))
      )
      if (gitModified) {
        attemptedRef.current.add(worktreeId)
        openWithOwner(gitModified.path.replaceAll('\\', '/'))
        return
      }

      try {
        const listing = await readFileExplorerDirectory(worktreeId, worktreePath, worktreePath)
        if (cancelled) {
          return
        }
        const entries = listing.entries
        const srcDir = entries.find((e) => e.isDirectory && e.name === 'src')
        if (srcDir) {
          try {
            const srcListing = await readFileExplorerDirectory(
              worktreeId,
              worktreePath,
              joinPath(worktreePath, 'src')
            )
            if (cancelled) {
              return
            }
            const srcFile = srcListing.entries.find(
              (e) => !e.isDirectory && isReadableTextName(e.name)
            )
            if (srcFile) {
              attemptedRef.current.add(worktreeId)
              openWithOwner(`src/${srcFile.name}`)
              return
            }
          } catch {
            // Fall through to root entry files if src cannot be listed.
          }
        }
        const files = entries.filter((e) => !e.isDirectory && isReadableTextName(e.name))
        const preferred =
          files.find((f) => PREFERRED_ENTRY_FILENAMES.has(f.name.toLowerCase())) ?? files[0]
        attemptedRef.current.add(worktreeId)
        if (preferred) {
          openWithOwner(preferred.name)
        }
      } catch {
        // Leave unattempted on transient SSH/WSL startup errors so reconnect can populate the editor.
      }
    }

    void pickAndOpen()
    return () => {
      cancelled = true
    }
  }, [activeWorktree?.id, activeWorktree?.path, enabled, openFileCount, worktreeId])
}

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
        className="flex h-9 min-h-9 shrink-0 items-center justify-between border-b border-border bg-sidebar/55 select-none"
      >
        <div
          role="tablist"
          aria-label={t('pelago.ide.openFileTabsAria', 'Open code files')}
          className="scrollbar-none flex h-full min-w-0 flex-1 items-stretch overflow-x-auto"
        >
          {worktreeFiles.map((file, index) => {
            const isSelected = activeFile?.id === file.id
            const label = basename(file.relativePath) || file.relativePath
            const isDiff = file.mode === 'diff'
            return (
              <div
                key={file.id}
                data-pelago-ide-file-tab={file.relativePath}
                className={cn(
                  'group relative flex h-full max-w-52 shrink-0 items-center border-r border-border/70 pr-1.5 transition-colors',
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
                  <span className="truncate" title={file.relativePath}>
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

        <div className="flex shrink-0 items-center gap-0.5 px-2">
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
