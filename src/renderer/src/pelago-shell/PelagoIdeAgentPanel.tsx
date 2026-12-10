// Right AI Coding Agent Sidebar mounting Pelago's real structured NativeChatView, live Git Changed Files Review bar, and coding composer.
import { Suspense, useCallback, useMemo, useRef, useState } from 'react'
import { Bot as BotIcon, MessageSquarePlus, Sparkles, X } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import { ActivityPortalContainer } from '@/components/ui/activity-portal-container'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { basename, joinPath } from '@/lib/path'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  PelagoIdeAgentComposer,
  PelagoIdeChangedFilesBar,
  type IdeAgentMode
} from './PelagoIdeAgentComposer'
import { launchPelagoIdeAgentSession } from './pelago-ide-agent-session-launch'
import {
  deletePelagoIdeAgentSession,
  getPelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'
import {
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab,
  setPelagoIdeRightAgentOpen,
  setPelagoIdeRightAgentWidth
} from './pelago-ide-layout-store'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

const NativeChatView = lazy(() => import('@/components/native-chat/NativeChatView'))

const STRUCTURED_AGENT_CANDIDATES: readonly TuiAgent[] = [
  'pelago-direct',
  'claude',
  'codex',
  'opencode',
  'antigravity',
  'cursor'
]

function isStructuredCandidate(id: string): id is TuiAgent {
  return STRUCTURED_AGENT_CANDIDATES.some((candidate) => candidate === id)
}

export function PelagoIdeAgentPanel({
  worktreeId,
  width,
  maxWidth = 560,
  resizable = true,
  onClose
}: {
  worktreeId: string | null
  width: number
  maxWidth?: number
  resizable?: boolean
  onClose?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeWorktree = useActiveWorktree()
  const detectedAgents = useAppStore((s) => readDetectedAgentsForWorktree(s, worktreeId))
  const openFiles = useAppStore((s) => s.openFiles)
  const activeFileId = useAppStore((s) =>
    worktreeId ? (s.activeFileIdByWorktree[worktreeId] ?? null) : s.activeFileId
  )
  const rawGitEntries = useAppStore((s) =>
    worktreeId ? s.gitStatusByWorktree[worktreeId] : undefined
  )
  const gitEntries = useMemo(() => rawGitEntries ?? [], [rawGitEntries])
  const ownerHostId = useAppStore((s) =>
    worktreeId ? resolveStructuredAgentSessionOwner(s, worktreeId) : LOCAL_EXECUTION_HOST_ID
  )
  const effectiveHostId = ownerHostId ?? LOCAL_EXECUTION_HOST_ID
  const target = useMemo(() => structuredAgentSessionTargetForHost(ownerHostId), [ownerHostId])

  const availableAgents = useMemo<TuiAgent[]>(() => {
    const detected = (detectedAgents ?? []).filter(isStructuredCandidate)
    const merged: TuiAgent[] = effectiveHostId === LOCAL_EXECUTION_HOST_ID ? ['pelago-direct'] : []
    for (const id of detected) {
      if (id === 'pelago-direct' && effectiveHostId !== LOCAL_EXECUTION_HOST_ID) {
        continue
      }
      if (!merged.includes(id)) {
        merged.push(id)
      }
    }
    return merged.length > 0 ? merged : ['claude']
  }, [detectedAgents, effectiveHostId])

  const [selectedAgent, setSelectedAgent] = useState<TuiAgent>(
    availableAgents[0] ?? 'pelago-direct'
  )
  const effectiveAgent = availableAgents.includes(selectedAgent)
    ? selectedAgent
    : (availableAgents[0] ?? 'pelago-direct')
  const [agentMode, setAgentMode] = useState<IdeAgentMode>('agent')
  const [draft, setDraft] = useState('')
  const [starting, setStarting] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [sessionRev, setSessionRev] = useState(0)
  const [panelHasFocus, setPanelHasFocus] = useState(false)
  const requestSeqRef = useRef(0)

  const currentSession = useMemo(() => {
    void sessionRev
    return worktreeId ? getPelagoIdeAgentSession(effectiveHostId, worktreeId) : null
  }, [effectiveHostId, sessionRev, worktreeId])

  const activeFile = useMemo(
    () => openFiles.find((f) => f.id === activeFileId && f.worktreeId === worktreeId) ?? null,
    [activeFileId, openFiles, worktreeId]
  )

  const resizeHandlers = usePelagoIdePaneResize({
    orientation: 'horizontal',
    direction: -1,
    value: width,
    min: 280,
    max: Math.max(280, maxWidth),
    onPreview: (next) => setPelagoIdeRightAgentWidth(next, false),
    onCommit: (next) => setPelagoIdeRightAgentWidth(next, true)
  })

  const handleReviewChanges = useCallback(() => {
    if (!worktreeId) {
      return
    }
    const worktreePath = activeWorktree?.id === worktreeId ? activeWorktree.path : null
    const firstChanged = gitEntries.find((entry) => entry.status !== 'deleted')
    if (firstChanged && worktreePath) {
      const rel = firstChanged.path.replaceAll('\\', '/')
      useAppStore
        .getState()
        .openDiff(worktreeId, joinPath(worktreePath, rel), rel, detectLanguage(rel), false)
      return
    }
    setPelagoIdeLeftOpen(true)
    setPelagoIdeLeftTab('source-control')
  }, [activeWorktree?.id, activeWorktree?.path, gitEntries, worktreeId])

  const startSessionWithPrompt = useCallback(
    async (rawPrompt: string) => {
      const trimmed = rawPrompt.trim()
      if (!trimmed || !worktreeId || !target || starting) {
        return
      }
      const seq = ++requestSeqRef.current
      setStarting(true)
      setLaunchError(null)
      try {
        const outcome = await launchPelagoIdeAgentSession({
          target,
          hostId: effectiveHostId,
          worktreeId,
          agent: effectiveAgent,
          agentMode,
          activeRelativePath: activeFile?.relativePath ?? null,
          prompt: trimmed,
          isCurrent: () => seq === requestSeqRef.current
        })
        if (outcome.ok === 'stale') {
          return
        }
        if (!outcome.ok) {
          setLaunchError(outcome.message)
          return
        }
        setDraft('')
        setSessionRev((prev) => prev + 1)
      } catch (error) {
        if (seq === requestSeqRef.current) {
          setLaunchError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setStarting(false)
        }
      }
    },
    [
      activeFile?.relativePath,
      agentMode,
      effectiveAgent,
      effectiveHostId,
      starting,
      target,
      worktreeId
    ]
  )

  const handleResetSession = useCallback(() => {
    requestSeqRef.current += 1
    setStarting(false)
    setLaunchError(null)
    if (!worktreeId) {
      return
    }
    const prev = deletePelagoIdeAgentSession(effectiveHostId, worktreeId)
    if (prev && target) {
      void closeStructuredAgentSession(target, prev.sessionId).catch(() => undefined)
    }
    setSessionRev((prevRev) => prevRev + 1)
  }, [effectiveHostId, target, worktreeId])

  const conversationKey = currentSession ? `${effectiveHostId}:${currentSession.sessionId}` : ''
  const viewTab = useMemo(
    () =>
      currentSession && worktreeId
        ? { tabId: currentSession.tabId, worktreeId, conversation: conversationKey }
        : null,
    [conversationKey, currentSession, worktreeId]
  )

  const quickPrompts = useMemo(() => {
    const fileLabel = activeFile ? basename(activeFile.relativePath) : null
    return [
      fileLabel
        ? t('pelago.ide.promptExplainFile', 'Explain {{file}} and its key flow', {
            file: fileLabel
          })
        : t('pelago.ide.promptRepoOverview', 'Summarize this repository structure'),
      t('pelago.ide.promptReviewDiff', 'Review current Git changes for bugs'),
      t('pelago.ide.promptWriteTests', 'Write focused unit tests for this module')
    ]
  }, [activeFile, t])

  return (
    <aside
      data-pelago-ide-agent-panel=""
      aria-label={t('pelago.ide.agentPanelAria', 'AI Coding Agent panel')}
      onFocusCapture={() => setPanelHasFocus(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setPanelHasFocus(false)
        }
      }}
      className="relative flex h-full shrink-0 flex-col overflow-hidden border-l border-sidebar-border bg-sidebar text-sidebar-foreground"
      style={{ width }}
    >
      {resizable ? (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemin={280}
          aria-valuemax={Math.max(280, maxWidth)}
          aria-label={t('pelago.ide.resizeAgentPanel', 'Resize AI Agent panel')}
          onMouseDown={resizeHandlers.onMouseDown}
          onKeyDown={resizeHandlers.onKeyDown}
          className="absolute top-0 left-0 z-20 h-full w-1 cursor-col-resize transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
        />
      ) : null}

      <header className="flex h-9 min-h-9 shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-2.5 select-none">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs font-medium text-sidebar-foreground">
            {currentSession?.title ?? t('pelago.ide.agentTitle', 'AI Coding Agent')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                data-pelago-ide-agent-new=""
                aria-label={t('pelago.ide.newAgentChat', 'New agent chat')}
                onClick={handleResetSession}
              >
                <MessageSquarePlus className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('pelago.ide.newAgentChat', 'New agent chat')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('pelago.ide.closeAgentPanel', 'Hide AI Agent panel')}
                onClick={() => (onClose ? onClose() : setPelagoIdeRightAgentOpen(false))}
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('pelago.ide.closeAgentPanel', 'Hide AI Agent panel')}
            </TooltipContent>
          </Tooltip>
        </div>
      </header>

      {currentSession && viewTab && target ? (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
          {gitEntries.length > 0 ? (
            <div className="shrink-0 border-b border-sidebar-border bg-sidebar/60 px-2.5 py-2">
              <PelagoIdeChangedFilesBar
                gitChangedCount={gitEntries.length}
                onReviewChanges={handleReviewChanges}
              />
            </div>
          ) : null}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <RecoverableRenderErrorBoundary
              boundaryId="ide.agent"
              surface="sidebar"
              compact
              resetKey={currentSession.sessionId}
            >
              <NativeChatViewTabContext value={viewTab}>
                <NativeChatPaneLifetime isVisible conversationKey={conversationKey}>
                  <NativeChatHostOutageOwner target={target}>
                    <NativeChatComposerEditorOwner>
                      <ActivityPortalContainer visible>
                        <Suspense fallback={null}>
                          <NativeChatView
                            mode="structured"
                            tabId={currentSession.tabId}
                            sessionId={currentSession.sessionId}
                            agent={currentSession.agent}
                            isVisible
                            isFocusedGroup={panelHasFocus}
                            target={target}
                          />
                        </Suspense>
                      </ActivityPortalContainer>
                    </NativeChatComposerEditorOwner>
                  </NativeChatHostOutageOwner>
                </NativeChatPaneLifetime>
              </NativeChatViewTabContext>
            </RecoverableRenderErrorBoundary>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-between overflow-hidden">
          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-y-auto px-4 py-5">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sidebar-border bg-sidebar-accent/55 px-2.5 py-0.5 text-3xs font-medium text-sidebar-foreground/85">
                <BotIcon className="size-3 text-primary" aria-hidden />
                <span>{getAgentLabel(effectiveAgent)}</span>
              </div>
              <h2 className="text-sm font-semibold tracking-tight text-sidebar-foreground">
                {t('pelago.ide.agentWelcomeTitle', 'Build, edit & review in this workspace')}
              </h2>
              <p className="text-xs leading-relaxed text-sidebar-foreground/70">
                {t(
                  'pelago.ide.agentWelcomeDesc',
                  'Ask the coding agent to edit files, run checks, or review diffs. Switching to Company Mode keeps tasks running uninterrupted.'
                )}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={!worktreeId || !target || starting}
                  onClick={() => void startSessionWithPrompt(prompt)}
                  className="w-full cursor-pointer rounded-lg border border-sidebar-border/80 bg-background/60 px-3 py-2 text-left text-xs text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>

          <PelagoIdeAgentComposer
            worktreeId={worktreeId}
            canSend={target !== null}
            draft={draft}
            starting={starting}
            launchError={launchError}
            gitChangedCount={gitEntries.length}
            agentMode={agentMode}
            selectedAgent={effectiveAgent}
            availableAgents={availableAgents}
            onDraftChange={setDraft}
            onModeChange={setAgentMode}
            onAgentChange={setSelectedAgent}
            onSubmit={() => void startSessionWithPrompt(draft)}
            onReviewChanges={handleReviewChanges}
          />
        </div>
      )}
    </aside>
  )
}
