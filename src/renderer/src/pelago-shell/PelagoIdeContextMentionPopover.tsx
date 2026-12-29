// `@` Context Mention Popover for the Engineering IDE Unified AI Composer.
import { useMemo, useState } from 'react'
import { AtSign, FileCode2, FileText, Folder, GitBranch, Plus, Search, TerminalSquare, X } from 'lucide-react'
import { toast } from 'sonner'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { basename } from '@/lib/path'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { withFolderPaths } from '../../../shared/quick-open/quick-open-folder-paths'
import {
  collectGitOrFolderDiffSummary,
  isDocPath,
  materializePelagoIdePromptWithContexts,
  readActiveBottomTerminalSnippet,
  readDocFileSnippet,
  type PelagoIdeContextAttachment,
  type PelagoIdeContextKind
} from './pelago-ide-context-mention-readers'

export {
  materializePelagoIdePromptWithContexts,
  type PelagoIdeContextAttachment,
  type PelagoIdeContextKind
}

type MentionCategory = 'all' | PelagoIdeContextKind
const EMPTY_GIT_ENTRIES: readonly GitStatusEntry[] = []
const MAX_VISIBLE_ITEMS = 24

function ContextKindIcon({ kind }: { kind: PelagoIdeContextAttachment['kind'] }): React.JSX.Element {
  if (kind === 'folder') { return <Folder className="size-3 shrink-0 text-primary/85" aria-hidden /> }
  if (kind === 'git') { return <GitBranch className="size-3 shrink-0 text-primary/85" aria-hidden /> }
  if (kind === 'terminal') { return <TerminalSquare className="size-3 shrink-0 text-primary/85" aria-hidden /> }
  if (kind === 'doc') { return <FileText className="size-3 shrink-0 text-primary/85" aria-hidden /> }
  return <FileCode2 className="size-3 shrink-0 text-primary/85" aria-hidden />
}

export function PelagoIdeContextPillsRow({
  disabled, showActiveFileAutoCapsule, activeFileRelativePath, attachedContexts,
  onToggleMention, onInsertActiveFile, onDismissActiveFile, onPreviewAttachment, onRemoveAttachment
}: {
  disabled: boolean; showActiveFileAutoCapsule: boolean; activeFileRelativePath: string | null
  attachedContexts: readonly PelagoIdeContextAttachment[]; onToggleMention: () => void
  onInsertActiveFile: () => void; onDismissActiveFile: (path: string) => void
  onPreviewAttachment: (item: PelagoIdeContextAttachment) => void; onRemoveAttachment: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div data-pelago-ide-composer-context-row="" className="flex min-w-0 flex-wrap items-center gap-1">
      <button type="button" disabled={disabled} data-pelago-ide-context-trigger="" onClick={onToggleMention} className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded-md border border-border/80 bg-muted/45 px-1.5 text-3xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45">
        <Plus className="size-2.5" aria-hidden /><AtSign className="size-2.5" aria-hidden />
        <span>{t('pelago.ide.context.addBtn', 'Context')}</span>
      </button>
      {showActiveFileAutoCapsule && activeFileRelativePath ? (
        <div className="inline-flex h-5 max-w-44 items-center gap-0.5 rounded-md border border-primary/30 bg-primary/8 pr-0.5 pl-1.5 text-3xs text-foreground">
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" data-pelago-ide-insert-active-file="" disabled={disabled} aria-label={t('pelago.ide.insertActiveFileAria', 'Insert @{{file}}', { file: activeFileRelativePath })} onClick={onInsertActiveFile} className="flex min-w-0 cursor-pointer items-center gap-1 font-mono disabled:cursor-not-allowed disabled:opacity-45">
                <AtSign className="size-2.5 shrink-0 text-primary" aria-hidden /><span className="truncate">{basename(activeFileRelativePath)}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>{t('pelago.ide.insertActiveFileTooltip', 'Insert @{{file}} into prompt', { file: activeFileRelativePath })}</TooltipContent>
          </Tooltip>
          <button type="button" aria-label={t('pelago.ide.context.dismissActiveFile', 'Dismiss active file suggestion')} onClick={() => onDismissActiveFile(activeFileRelativePath)} className="inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-2.5" aria-hidden />
          </button>
        </div>
      ) : null}
      {attachedContexts.map((item) => (
        <div key={item.id} data-pelago-ide-context-pill={item.id} className="inline-flex h-5 max-w-44 items-center gap-1 rounded-md border border-border bg-muted/60 pr-0.5 pl-1.5 text-3xs text-foreground">
          <button type="button" title={item.detail ?? item.label} onClick={() => onPreviewAttachment(item)} className="flex min-w-0 cursor-pointer items-center gap-1 truncate hover:underline">
            <ContextKindIcon kind={item.kind} /><span className="truncate font-mono">{item.label}</span>
          </button>
          <button type="button" aria-label={t('pelago.ide.context.removePill', 'Remove {{label}}', { label: item.label })} onClick={() => onRemoveAttachment(item.id)} className="inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-2.5" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  )
}

export function PelagoIdeContextMentionPopover({
  open,
  onOpenChange,
  worktreeId,
  worktreePath,
  hostId,
  isGitWorkspace,
  query,
  onQueryChange,
  attachedIds,
  onAttach,
  children
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  worktreeId: string | null
  worktreePath: string | null
  hostId: ExecutionHostId
  isGitWorkspace: boolean
  query: string
  onQueryChange: (query: string) => void
  attachedIds: ReadonlySet<string>
  onAttach: (attachment: PelagoIdeContextAttachment) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [category, setCategory] = useState<MentionCategory>('all')
  const [busyAction, setBusyAction] = useState<'git' | 'terminal' | 'doc' | null>(null)
  const rawGitEntries = useAppStore((s) => (worktreeId ? s.gitStatusByWorktree[worktreeId] : undefined))
  const gitEntries = rawGitEntries ?? EMPTY_GIT_ENTRIES

  const fileListing = useRuntimeFileListForWorktree({
    enabled: open && Boolean(worktreeId),
    worktreeId,
    query
  })

  const normalizedQuery = query.trim().toLowerCase()

  const { fileCandidates, folderCandidates, docCandidates } = useMemo(() => {
    const rawFiles = fileListing.files
    const matches = (item: string) =>
      !normalizedQuery || item.toLowerCase().includes(normalizedQuery)
    const docs = rawFiles
      .filter((p) => !p.endsWith('/') && isDocPath(p) && matches(p))
      .slice(0, MAX_VISIBLE_ITEMS)
    return {
      fileCandidates: rawFiles.filter((p) => !p.endsWith('/') && matches(p)).slice(0, MAX_VISIBLE_ITEMS),
      folderCandidates: withFolderPaths(rawFiles)
        .filter((p) => p.endsWith('/') && matches(p))
        .slice(0, MAX_VISIBLE_ITEMS),
      docCandidates: docs
    }
  }, [fileListing.files, normalizedQuery])

  const visibleFileCandidates = useMemo(() => {
    if (category !== 'all' || docCandidates.length === 0) {
      return fileCandidates
    }
    const docSet = new Set(docCandidates)
    return fileCandidates.filter((filePath) => !docSet.has(filePath))
  }, [category, docCandidates, fileCandidates])

  const changesLabel = isGitWorkspace
    ? t('pelago.ide.context.gitChanges', 'Git Changes')
    : t('pelago.ide.context.snapshotChanges', 'Snapshot changes')

  const attachGit = (): void => {
    if (!worktreeId || busyAction) { return }
    setBusyAction('git')
    void collectGitOrFolderDiffSummary({
      worktreeId, worktreePath, hostId, isGitWorkspace, gitEntries
    }).then(
      (content) => {
        setBusyAction(null)
        if (!content) {
          toast.info(t('pelago.ide.context.noGitChanges', 'No uncommitted changes in this workspace.'))
          return
        }
        onAttach({
          id: 'git:changes',
          kind: 'git',
          label: changesLabel,
          detail:
            isGitWorkspace && gitEntries.length > 0
              ? t('pelago.ide.changedFilesCount', '{{count}} files changed', { count: gitEntries.length })
              : t('pelago.ide.context.liveDiff', 'Uncommitted workspace diff'),
          content
        })
        onOpenChange(false)
      },
      () => setBusyAction(null)
    )
  }

  const attachTerminal = (): void => {
    if (busyAction) { return }
    setBusyAction('terminal')
    void readActiveBottomTerminalSnippet(worktreeId).then(
      (content) => {
        setBusyAction(null)
        if (!content) {
          toast.info(t('pelago.ide.context.noTerminalOutput', 'No terminal output in the current workspace yet.'))
          return
        }
        onAttach({
          id: 'terminal:active',
          kind: 'terminal',
          label: t('pelago.ide.context.terminalOutput', 'Terminal Output'),
          detail: t('pelago.ide.context.recentTerminalLines', 'Recent terminal buffer'),
          content
        })
        onOpenChange(false)
      },
      () => setBusyAction(null)
    )
  }

  const attachDoc = (relPath: string): void => {
    if (!worktreeId || busyAction) { return }
    setBusyAction('doc')
    void readDocFileSnippet(worktreeId, worktreePath, relPath).then(
      (snippet) => {
        setBusyAction(null)
        onAttach({
          id: `doc:${relPath}`,
          kind: 'doc',
          label: basename(relPath),
          detail: relPath,
          path: relPath,
          ...(snippet ? { content: snippet } : {})
        })
        onOpenChange(false)
      },
      () => setBusyAction(null)
    )
  }

  const categories: { id: MentionCategory; label: string }[] = [
    { id: 'all', label: t('pelago.ide.context.catAll', 'All') },
    { id: 'file', label: t('pelago.ide.context.catFile', 'Files') },
    { id: 'folder', label: t('pelago.ide.context.catFolder', 'Folders') },
    {
      id: 'git',
      label: isGitWorkspace
        ? t('pelago.ide.context.catGit', 'Git Changes')
        : t('pelago.ide.context.snapshotChanges', 'Snapshot changes')
    },
    { id: 'terminal', label: t('pelago.ide.context.catTerminal', 'Terminal') },
    { id: 'doc', label: t('pelago.ide.context.catDoc', 'Docs') }
  ]

  const changesSearchHaystack = isGitWorkspace
    ? 'git diff changes 变更'
    : 'snapshot folder diff changes 快照 工作区 变更'
  const showGitQuick = (category === 'all' || category === 'git') && (!normalizedQuery || changesSearchHaystack.includes(normalizedQuery))
  const showTerminalQuick = (category === 'all' || category === 'terminal') && (!normalizedQuery || 'terminal output 终端 输出'.includes(normalizedQuery))

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <div className="w-full">{children}</div>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        data-pelago-ide-context-popover=""
        className="w-80 max-w-[calc(100vw-2rem)]"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="space-y-2 p-2">
          <div className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              type="text"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              aria-label={t('pelago.ide.context.searchAria', 'Search context to attach')}
              placeholder={t('pelago.ide.context.searchPlaceholder', 'Search files, folders, docs…')}
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                data-pelago-ide-context-cat={cat.id}
                onClick={() => setCategory(cat.id)}
                className={cn(
                  'cursor-pointer rounded-md px-1.5 py-0.5 text-3xs font-medium transition-colors',
                  category === cat.id ? 'bg-primary/15 text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="scrollbar-sleek flex max-h-56 flex-col gap-0.5 overflow-y-auto">
            {showGitQuick ? (
              <button
                type="button"
                data-pelago-ide-context-item="git"
                disabled={!worktreeId || busyAction !== null || attachedIds.has('git:changes')}
                onClick={attachGit}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="truncate font-medium">{changesLabel}</span>
                </span>
                <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                  {isGitWorkspace && gitEntries.length > 0
                    ? t('pelago.ide.changedFilesCount', '{{count}} files changed', { count: gitEntries.length })
                    : t('pelago.ide.context.liveDiff', 'Uncommitted workspace diff')}
                </span>
              </button>
            ) : null}

            {showTerminalQuick ? (
              <button
                type="button"
                data-pelago-ide-context-item="terminal"
                disabled={busyAction !== null || attachedIds.has('terminal:active')}
                onClick={attachTerminal}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <TerminalSquare className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="truncate font-medium">{t('pelago.ide.context.terminalOutput', 'Terminal Output')}</span>
                </span>
                <span className="shrink-0 text-3xs text-muted-foreground">{t('pelago.ide.context.recentTerminalLines', 'Recent terminal buffer')}</span>
              </button>
            ) : null}

            {(category === 'all' || category === 'doc') &&
              docCandidates.map((docPath) => (
                <button
                  key={`doc:${docPath}`}
                  type="button"
                  data-pelago-ide-context-item={`doc:${docPath}`}
                  disabled={busyAction !== null || attachedIds.has(`doc:${docPath}`)}
                  onClick={() => attachDoc(docPath)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent disabled:opacity-50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-mono text-2xs">{docPath}</span>
                  </span>
                  <span className="shrink-0 text-3xs text-muted-foreground">{t('pelago.ide.context.catDoc', 'Docs')}</span>
                </button>
              ))}

            {(category === 'all' || category === 'folder') &&
              folderCandidates.map((folderPath) => (
                <button
                  key={`folder:${folderPath}`}
                  type="button"
                  data-pelago-ide-context-item={`folder:${folderPath}`}
                  disabled={attachedIds.has(`folder:${folderPath}`)}
                  onClick={() => {
                    onAttach({ id: `folder:${folderPath}`, kind: 'folder', label: folderPath.replace(/\/$/, ''), detail: folderPath, path: folderPath })
                    onOpenChange(false)
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent disabled:opacity-50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-mono text-2xs">{folderPath}</span>
                  </span>
                  <span className="shrink-0 text-3xs text-muted-foreground">{t('pelago.ide.context.catFolder', 'Folders')}</span>
                </button>
              ))}

            {(category === 'all' || category === 'file') &&
              visibleFileCandidates.map((filePath) => (
                <button
                  key={`file:${filePath}`}
                  type="button"
                  data-pelago-ide-context-item={`file:${filePath}`}
                  disabled={attachedIds.has(`file:${filePath}`)}
                  onClick={() => {
                    onAttach({ id: `file:${filePath}`, kind: 'file', label: basename(filePath), detail: filePath, path: filePath })
                    onOpenChange(false)
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent disabled:opacity-50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-mono text-2xs">{filePath}</span>
                  </span>
                  <span className="shrink-0 text-3xs text-muted-foreground">{t('pelago.ide.context.catFile', 'Files')}</span>
                </button>
              ))}

            {fileListing.loading ? (
              <div className="px-2 py-1.5 text-3xs text-muted-foreground">
                {t('pelago.ide.breadcrumbs.loading', 'Loading…')}
              </div>
            ) : null}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
