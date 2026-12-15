// Right AI Coding Agent Sidebar mounting Pelago's real structured NativeChatView, live Git Changed Files Review bar, and coding composer.
import { useCallback, useMemo, useRef, useState } from 'react'
import { Bot as BotIcon, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { resolvePaneWslDistro } from '@/components/terminal-pane/host-state/terminal-pane-wsl-distro'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { basename } from '@/lib/path'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { isModelFabricSelectionRunnable } from '../../../shared/model-fabric/model-fabric-readiness'
import { PelagoIdeActiveAgentBody } from './PelagoIdeActiveAgentBody'
import { PelagoIdeAgentComposer } from './PelagoIdeAgentComposer'
import {
  PelagoIdeActiveFileChip,
  PelagoIdeAgentResetControl
} from './PelagoIdeAgentHeaderControls'
import { isModelFabricReady, resolvePelagoIdeAvailableAgents } from './pelago-ide-agent-readiness'
import { openPelagoIdeReviewChanges } from './pelago-ide-agent-review'
import { launchPelagoIdeAgentSession } from './pelago-ide-agent-session-launch'
import {
  deletePelagoIdeAgentSession,
  usePelagoIdeAgentComposerDraft,
  usePelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'
import { setPelagoIdeRightAgentOpen, setPelagoIdeRightAgentWidth } from './pelago-ide-layout-store'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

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
  const disabledTuiAgents = useAppStore((s) => s.settings?.disabledTuiAgents)
  const enabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const defaultModelFabric = useAppStore((s) => s.settings?.pelagoDefaultModelFabric ?? null)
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
  const isLocalHost = effectiveHostId === LOCAL_EXECUTION_HOST_ID
  const wslDistro = useAppStore((s) => {
    if (!isLocalHost || !worktreeId) {
      return null
    }
    const wtPath =
      activeWorktree?.id === worktreeId
        ? activeWorktree.path
        : (s.getKnownWorktreeById?.(worktreeId, effectiveHostId)?.path ??
          worktreeId.split('::')[1] ??
          '')
    return (
      resolvePaneWslDistro(s, worktreeId, wtPath) ??
      (wtPath ? (parseWslUncPath(wtPath)?.distro ?? null) : null)
    )
  })
  const isWslWorktree = Boolean(wslDistro)
  const isNativeLocalHost = isLocalHost && !isWslWorktree
  const target = useMemo(() => structuredAgentSessionTargetForHost(ownerHostId), [ownerHostId])
  const {
    providers: fabricProviders,
    routeGroups: fabricRouteGroups,
    loading: fabricLoading
  } = useModelFabricProviders({ hostId: effectiveHostId, enabled: isNativeLocalHost })
  const pelagoDirectReady = useMemo(
    () => isModelFabricReady(fabricProviders, fabricRouteGroups),
    [fabricProviders, fabricRouteGroups]
  )
  const runnableDefaultModelFabric = useMemo(
    () =>
      isNativeLocalHost &&
      defaultModelFabric &&
      isModelFabricSelectionRunnable(defaultModelFabric, fabricProviders, fabricRouteGroups)
        ? defaultModelFabric
        : null,
    [defaultModelFabric, fabricProviders, fabricRouteGroups, isNativeLocalHost]
  )
  const availableAgents = useMemo<TuiAgent[]>(
    () =>
      resolvePelagoIdeAvailableAgents({
        detectedAgents,
        hostId: effectiveHostId,
        isWslWorktree,
        pelagoDirectReady,
        fabricLoading,
        disabledTuiAgents,
        pelagoEnabledExternalAgents: enabledExternalAgents ?? []
      }),
    [detectedAgents, disabledTuiAgents, effectiveHostId, enabledExternalAgents, fabricLoading, isWslWorktree, pelagoDirectReady]
  )
  const { draft, effectiveAgent, agentMode, setDraft, setSelectedAgent, setAgentMode } =
    usePelagoIdeAgentComposerDraft(effectiveHostId, worktreeId, availableAgents)
  const needsRemoteExternalCliSetup = !isNativeLocalHost && availableAgents.length === 0
  const needsModelFabricSetup =
    isNativeLocalHost && effectiveAgent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady
  const waitingForFabricReadiness =
    isNativeLocalHost && effectiveAgent === 'pelago-direct' && fabricLoading
  const handleOpenModelFabricSettings = useCallback(() => {
    useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'models' })
  }, [])
  const handleOpenAgentSettings = useCallback(() => {
    const state = useAppStore.getState()
    state.openSettingsPage()
    state.openSettingsTarget({ pane: 'agents', repoId: null })
  }, [])
  const [starting, setStarting] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [setupAttentionCount, setSetupAttentionCount] = useState(0)
  const [panelHasFocus, setPanelHasFocus] = useState(false)
  const requestSeqRef = useRef(0)
  const currentSession = usePelagoIdeAgentSession(effectiveHostId, worktreeId)
  const activeSessionNeedsModelFabricSetup =
    isNativeLocalHost && currentSession?.agent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady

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
    const worktreePath = activeWorktree?.id === worktreeId ? activeWorktree.path : null
    openPelagoIdeReviewChanges({ worktreeId, worktreePath, gitEntries })
  }, [activeWorktree?.id, activeWorktree?.path, gitEntries, worktreeId])

  const startSessionWithPrompt = useCallback(
    async (rawPrompt: string) => {
      const trimmed = rawPrompt.trim()
      if (!trimmed || !worktreeId || !target || !effectiveAgent || starting || waitingForFabricReadiness) {
        return
      }
      if (needsModelFabricSetup) {
        const message = t(
          'pelago.ide.directNeedsProvider',
          'No Model Fabric provider is configured yet. Add an API key or local Ollama model, or switch to another coding agent below.'
        )
        setLaunchError(message)
        setSetupAttentionCount((count) => count + 1)
        toast.warning(message, {
          action: {
            label: t('pelago.ide.configureModelFabric', 'Configure Model Fabric'),
            onClick: handleOpenModelFabricSettings
          }
        })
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
          defaultModelFabric: runnableDefaultModelFabric,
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
      handleOpenModelFabricSettings,
      needsModelFabricSetup,
      runnableDefaultModelFabric,
      setDraft,
      starting,
      t,
      target,
      waitingForFabricReadiness,
      worktreeId
    ]
  )

  const handleResetSession = useCallback(() => {
    requestSeqRef.current += 1
    setStarting(false)
    setLaunchError(null)
    setSetupAttentionCount(0)
    if (!worktreeId) {
      return
    }
    const prev = deletePelagoIdeAgentSession(effectiveHostId, worktreeId)
    if (prev && target) {
      void closeStructuredAgentSession(target, prev.sessionId).catch(() => undefined)
    }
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
          <PelagoIdeAgentResetControl
            hasActiveSession={currentSession !== null}
            onConfirmReset={handleResetSession}
          />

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
        <>
          {activeFile ? <PelagoIdeActiveFileChip relativePath={activeFile.relativePath} /> : null}
          <PelagoIdeActiveAgentBody
            session={currentSession}
            viewTab={viewTab}
            conversationKey={conversationKey}
            target={target}
            panelHasFocus={panelHasFocus}
            gitChangedCount={gitEntries.length}
            needsModelFabricSetup={activeSessionNeedsModelFabricSetup}
            onReviewChanges={handleReviewChanges}
            onOpenModelFabricSettings={handleOpenModelFabricSettings}
            onStartNewSession={handleResetSession}
          />
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-between overflow-hidden">
          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-y-auto px-4 py-5">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sidebar-border bg-sidebar-accent/55 px-2.5 py-0.5 text-3xs font-medium text-sidebar-foreground/85">
                <BotIcon className="size-3 text-primary" aria-hidden />
                <span>
                  {effectiveAgent
                    ? getAgentLabel(effectiveAgent)
                    : t('pelago.ide.noCodingAgent', 'No coding agent')}
                </span>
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
                  disabled={
                    !worktreeId ||
                    !target ||
                    !effectiveAgent ||
                    starting ||
                    waitingForFabricReadiness
                  }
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
            canSend={target !== null && effectiveAgent !== null && !waitingForFabricReadiness}
            draft={draft}
            starting={starting}
            launchError={launchError}
            needsModelFabricSetup={needsModelFabricSetup}
            needsRemoteExternalCliSetup={needsRemoteExternalCliSetup}
            setupAttentionCount={setupAttentionCount}
            gitChangedCount={gitEntries.length}
            activeFileRelativePath={activeFile?.relativePath ?? null}
            agentMode={agentMode}
            selectedAgent={effectiveAgent}
            availableAgents={availableAgents}
            onDraftChange={setDraft}
            onModeChange={setAgentMode}
            onAgentChange={(next) => {
              setLaunchError(null)
              setSetupAttentionCount(0)
              setSelectedAgent(next)
            }}
            onSubmit={() => void startSessionWithPrompt(draft)}
            onReviewChanges={handleReviewChanges}
            onOpenModelFabricSettings={handleOpenModelFabricSettings}
            onOpenAgentSettings={handleOpenAgentSettings}
          />
        </div>
      )}
    </aside>
  )
}
