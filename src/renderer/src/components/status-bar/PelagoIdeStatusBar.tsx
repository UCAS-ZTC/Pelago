// Cursor-style Engineering Mode bottom status bar: Remote Env, Git Branch/Sync, Problems, Cursor, Indent, Encoding, Language, Model Routing Center.
import React, { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Gauge,
  GitBranch,
  Loader2,
  XCircle
} from 'lucide-react'
import {
  requestPelagoIdeNarrowSheet,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab
} from '@/pelago-shell/pelago-ide-layout-store'
import { usePelagoIdeFocusedFileId } from '@/pelago-shell/pelago-ide-focused-file'
import { usePelagoIdeProblemsBadgeCount } from '@/pelago-shell/PelagoIdeProblemsPanel'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { isGitRepoKind } from '../../../../shared/repository/repo-kind'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkspaceCleanupStatusChip } from '../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import { StatusBarAttentionPill } from './attention/StatusBarAttentionPill'
import { StatusBarVisibilityMenu } from './composition/StatusBarVisibilityMenu'
import type { StatusBarController } from './composition/use-status-bar-controller'
import { PelagoIdeEncodingMenu } from './PelagoIdeEncodingMenu'
import { PelagoIdeStatusBarRemoteMenu } from './PelagoIdeStatusBarRemoteMenu'
import { PelagoIdeStatusBarSegments } from './PelagoIdeStatusBarSegments'
import { PelagoStatusBarModeMenu } from './PelagoStatusBarModeMenu'
import { StatusBarUsageArea } from './StatusBarUsageArea'

const LANGUAGE_LABELS: Record<string, string> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  json: 'JSON',
  jsonl: 'JSONL',
  markdown: 'Markdown',
  python: 'Python',
  rust: 'Rust',
  go: 'Go',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  html: 'HTML',
  xml: 'XML',
  yaml: 'YAML',
  ini: 'INI',
  shell: 'Shell',
  powershell: 'PowerShell',
  bat: 'Batch',
  sql: 'SQL',
  graphql: 'GraphQL',
  dockerfile: 'Dockerfile',
  dotenv: 'Dotenv',
  java: 'Java',
  kotlin: 'Kotlin',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  ruby: 'Ruby',
  php: 'PHP',
  swift: 'Swift',
  vue: 'Vue',
  svelte: 'Svelte',
  astro: 'Astro',
  zig: 'Zig',
  plaintext: 'Plain Text'
}

function formatLanguageDisplay(language: string | undefined, filePath: string | undefined): string {
  const lowerPath = filePath?.toLowerCase() ?? ''
  if (lowerPath.endsWith('.tsx')) {
    return 'TypeScript React'
  }
  if (lowerPath.endsWith('.jsx')) {
    return 'JavaScript React'
  }
  if (!language) {
    return 'Plain Text'
  }
  return LANGUAGE_LABELS[language] ?? language.charAt(0).toUpperCase() + language.slice(1)
}

function openSettingsPane(pane: 'models' | 'servers'): void {
  void leaveSettingsThen(
    () => useAppStore.getState().activeView === 'settings',
    () => {
      const s = useAppStore.getState()
      s.openSettingsTarget({ pane, repoId: null })
      if (s.activeView !== 'settings') {
        s.openSettingsPage()
      }
    }
  )
}

export function PelagoIdeStatusBar({
  controller,
  onContextMenuCapture
}: {
  controller: StatusBarController
  onContextMenuCapture: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element {
  const t = useTranslate()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  // Select only the active workspace's primitive Git branch string instead of subscribing to whole fleet worktree maps.
  const gitBranch = useAppStore((s) => {
    if (!activeWorktreeId) {
      return null
    }
    const wt = findKnownWorktreeById(s, activeWorktreeId, activeHostId ?? undefined)
    if (!wt) {
      return null
    }
    const repo = s.repos.find((r) =>
      repoMatchesHostIdentity(r, wt.repoId, wt.hostId ?? activeHostId ?? 'local')
    )
    if (!repo || !isGitRepoKind(repo)) {
      return null
    }
    const branch = wt.branch?.replace(/^refs\/heads\//, '') || wt.head?.slice(0, 7) || ''
    return branch || null
  })
  const remoteStatus = useAppStore((s) =>
    activeWorktreeId ? s.remoteStatusesByWorktree[activeWorktreeId] : undefined
  )
  const focusedFileId = usePelagoIdeFocusedFileId(activeWorktreeId)
  const activeFile = useAppStore(
    useShallow((s) => {
      if (!focusedFileId) {
        return null
      }
      const match = s.openFiles.find((f) => f.id === focusedFileId)
      if (!match) {
        return null
      }
      return {
        id: match.id,
        language: match.language,
        filePath: match.filePath,
        encoding: match.encoding,
        isDirty: Boolean(match.isDirty),
        readOnly: Boolean(match.readOnly),
        mode: match.mode
      }
    })
  )
  const cursorLine = useAppStore((s) => (activeFile ? (s.editorCursorLine[activeFile.id] ?? 1) : null))
  const cursorColumn = useAppStore((s) =>
    activeFile ? (s.editorCursorColumn?.[activeFile.id] ?? 1) : null
  )
  const indent = useAppStore((s) =>
    activeFile ? s.editorIndentationByFile?.[activeFile.id] : undefined
  )
  const problems = usePelagoIdeProblemsBadgeCount(activeWorktreeId)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const spaces = indent?.insertSpaces ?? true
  const tabSize = indent?.tabSize ?? 2

  return (
    <TooltipProvider>
      <div
        data-orca-status-bar=""
        data-pelago-status-bar="pro"
        className="relative flex h-6 min-h-[24px] shrink-0 items-center justify-between gap-2 overflow-clip border-t border-border bg-sidebar pr-3 text-xs whitespace-nowrap select-none [overflow-clip-margin:3px]"
        onContextMenuCapture={onContextMenuCapture}
      >
        <div className="flex shrink-0 items-center gap-2">
          <PelagoIdeStatusBarRemoteMenu
            busyKey={busyKey}
            setBusyKey={setBusyKey}
            onOpenServersSettings={() => openSettingsPane('servers')}
          />

          {gitBranch ? (
            <button
              type="button"
              data-pelago-ide-git-branch=""
              title={t('pelago.ide.statusBar.switchBranchTip', 'View workspaces & branches')}
              onClick={() => {
                setPelagoIdeLeftTab('worktrees')
                setPelagoIdeLeftOpen(true)
                requestPelagoIdeNarrowSheet('left')
              }}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-3xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <GitBranch className="size-3 shrink-0" aria-hidden />
              <span className="max-w-32 truncate">{gitBranch}</span>
              {remoteStatus?.hasUpstream && (remoteStatus.ahead > 0 || remoteStatus.behind > 0) ? (
                <span className="inline-flex items-center gap-1 font-mono text-3xs opacity-80 tabular-nums">
                  {remoteStatus.ahead > 0 ? (
                    <span className="inline-flex items-center">
                      <ArrowUp className="size-2.5" aria-hidden />
                      {remoteStatus.ahead}
                    </span>
                  ) : null}
                  {remoteStatus.behind > 0 ? (
                    <span className="inline-flex items-center">
                      <ArrowDown className="size-2.5" aria-hidden />
                      {remoteStatus.behind}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </button>
          ) : null}

          <button
            type="button"
            data-pelago-ide-problems-badge=""
            aria-label={t(
              'pelago.ide.statusBar.problemsAria',
              'Problems: {{errors}} errors, {{warnings}} warnings',
              {
                errors: problems.errorCount,
                warnings: problems.warningCount
              }
            )}
            onClick={() => {
              setPelagoIdeBottomOpen(true)
              setPelagoIdeBottomTab('problems')
            }}
            className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-2 rounded px-1.5 text-3xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                'inline-flex items-center gap-0.5 tabular-nums',
                problems.errorCount > 0 && 'text-destructive'
              )}
            >
              <XCircle className="size-3 shrink-0" aria-hidden />
              {problems.errorCount}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-0.5 tabular-nums',
                problems.warningCount > 0 && 'text-status-warning-text'
              )}
            >
              <AlertTriangle className="size-3 shrink-0" aria-hidden />
              {problems.warningCount}
            </span>
          </button>

        </div>

        {/* Takes what is left, and gives way first when the window is narrow. */}
        <div className="flex min-w-0 flex-1 items-center overflow-hidden">
          {controller.hasEnabledExternalUsageProviders ? (
            <StatusBarUsageArea controller={controller} />
          ) : null}
        </div>

        <PelagoIdeStatusBarSegments controller={controller}>
          {activeFile && cursorLine !== null && cursorColumn !== null ? (
            <span
              data-pelago-ide-cursor-pos=""
              className="px-1 text-3xs text-muted-foreground tabular-nums"
            >
              {t('pelago.ide.statusBar.cursorPos', 'Ln {{line}}, Col {{column}}', {
                line: cursorLine,
                column: cursorColumn
              })}
            </span>
          ) : null}
          {activeFile ? (
            <>
              <span
                data-pelago-ide-indent=""
                className="hidden px-1 text-3xs text-muted-foreground sm:inline tabular-nums"
              >
                {spaces
                  ? t('pelago.ide.statusBar.indentSpaces', 'Spaces: {{size}}', { size: tabSize })
                  : t('pelago.ide.statusBar.indentTabs', 'Tab Size: {{size}}', { size: tabSize })}
              </span>
              <PelagoIdeEncodingMenu
                fileId={activeFile.id}
                encoding={activeFile.encoding}
                isDirty={activeFile.isDirty}
                readOnly={activeFile.readOnly}
                mode={activeFile.mode}
              />
              <span
                data-pelago-ide-language=""
                className="px-1 text-3xs font-medium text-foreground/85"
              >
                {formatLanguageDisplay(activeFile.language, activeFile.filePath)}
              </span>
            </>
          ) : null}
        </PelagoIdeStatusBarSegments>

        {/* Pinned outside the scrolling strip so cleanup progress, resume/updates, routing, and mode menu stay reachable. */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-pelago-model-fabric-pill=""
            title={t('pelago.quotaBar.openModelsTip', 'Open Model Routing & Tier Policy')}
            onClick={() => openSettingsPane('models')}
            className="inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {busyKey ? (
              <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden />
            ) : (
              <Gauge className="size-3 shrink-0 text-primary" aria-hidden />
            )}
            <span>{t('pelago.quotaBar.modelFabric', 'Model Routing Center')}</span>
          </button>
          <WorkspaceCleanupStatusChip />
          <StatusBarAttentionPill />
          <PelagoStatusBarModeMenu
            showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
            showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
          />
        </div>

        <StatusBarVisibilityMenu controller={controller} />
      </div>
    </TooltipProvider>
  )
}
