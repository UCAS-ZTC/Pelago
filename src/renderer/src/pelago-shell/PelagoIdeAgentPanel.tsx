// Right AI Coding Agent Sidebar mounting Pelago's real structured NativeChatView, live Git Changed Files Review bar, and coding composer.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled, useLocalBotsLoaded } from '@/lib/bot-catalog'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { isModelFabricSelectionRunnable } from '../../../shared/model-fabric/model-fabric-readiness'
import { isRealWorkspaceFileTab } from './PelagoIdeAgentHeaderControls'
import { PelagoIdeAgentPanelView } from './PelagoIdeAgentPanelView'
import {
  buildPelagoIdeAgentQuickPrompts,
  isPelagoIdeGitWorkspace,
  resolvePelagoIdeWslDistro
} from './pelago-ide-agent-quick-prompts'
import { isModelFabricReady, resolvePelagoIdeAvailableAgents } from './pelago-ide-agent-readiness'
import { openPelagoIdeReviewChanges } from './pelago-ide-agent-review'
import { launchPelagoIdeAgentSession } from './pelago-ide-agent-session-launch'
import {
  deletePelagoIdeAgentSession,
  usePelagoIdeAgentComposerDraft,
  usePelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'
import { setPelagoIdeRightAgentOpen, setPelagoIdeRightAgentWidth } from './pelago-ide-layout-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

export function PelagoIdeAgentPanel({
  worktreeId,
  width,
  maxWidth = 560,
  resizable = true,
  hidden = false,
  onClose
}: {
  worktreeId: string | null
  width: number
  maxWidth?: number
  resizable?: boolean
  hidden?: boolean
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
  const wslDistro = useAppStore((s) =>
    resolvePelagoIdeWslDistro(s, worktreeId, activeWorktree, effectiveHostId)
  )
  const isGitWorkspace = useAppStore((s) =>
    isPelagoIdeGitWorkspace(s, worktreeId, activeWorktree, effectiveHostId)
  )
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
  const botsEnabled = useBotsEnabled()
  const localBotsLoaded = useLocalBotsLoaded()
  const allBots = useBots(botsEnabled && isLocalHost)
  const localActiveEmployees = useMemo(
    () =>
      isLocalHost
        ? allBots.filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID && !bot.paused)
        : [],
    [allBots, isLocalHost]
  )
  const {
    draft,
    effectiveAgent,
    agentMode,
    personaBotId: draftPersonaBotId,
    setDraft,
    setSelectedAgent,
    setAgentMode,
    setPersonaBotId
  } = usePelagoIdeAgentComposerDraft(effectiveHostId, worktreeId, availableAgents)
  const needsRemoteExternalCliSetup = !isNativeLocalHost && availableAgents.length === 0
  const needsModelFabricSetup =
    isNativeLocalHost && effectiveAgent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady
  const waitingForFabricReadiness =
    isNativeLocalHost && effectiveAgent === 'pelago-direct' && fabricLoading
  const handleOpenModelFabricSettings = useCallback(() => {
    switchPelagoWorkspaceTier('simple', { exitZen: true, skipRestore: true })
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
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [panelHasFocus, setPanelHasFocus] = useState(false)
  const panelRef = useRef<HTMLElement | null>(null)
  useKeepFloatingTerminalTriggerClear(panelRef, !hidden)
  const requestSeqRef = useRef(0)
  useEffect(() => {
    requestSeqRef.current += 1
    setStarting(false)
    setLaunchError(null)
    setSetupAttentionCount(0)
  }, [effectiveHostId, worktreeId])
  const currentSession = usePelagoIdeAgentSession(effectiveHostId, worktreeId)
  const employeeBindingEnabled = botsEnabled && isLocalHost
  const effectivePersonaBotId = employeeBindingEnabled
    ? currentSession
      ? (currentSession.personaBotId ?? null)
      : draftPersonaBotId
    : null
  const effectivePersonaBot = useMemo(
    () =>
      effectivePersonaBotId
        ? (localActiveEmployees.find((bot) => bot.id === effectivePersonaBotId) ?? null)
        : null,
    [effectivePersonaBotId, localActiveEmployees]
  )
  const boundEmployeeUnavailable = Boolean(
    employeeBindingEnabled && localBotsLoaded && currentSession?.personaBotId && !effectivePersonaBot
  )
  const activeSessionNeedsModelFabricSetup =
    isNativeLocalHost && currentSession?.agent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady

  const activeFile = useMemo(() => {
    const candidate =
      openFiles.find((f) => f.id === activeFileId && f.worktreeId === worktreeId) ?? null
    return isRealWorkspaceFileTab(candidate) ? candidate : null
  }, [activeFileId, openFiles, worktreeId])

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
          'No Model Routing Center provider is configured yet. Add an API key or local Ollama model, or switch to another coding agent below.'
        )
        setLaunchError(message)
        setSetupAttentionCount((count) => count + 1)
        toast.warning(message, {
          action: {
            label: t('pelago.ide.configureModelFabric', 'Configure Model Routing Center'),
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
          personaBotId: effectivePersonaBot?.id ?? null,
          personaBotName: effectivePersonaBot?.name ?? null,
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
      effectivePersonaBot?.id,
      effectivePersonaBot?.name,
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

  const handleSelectEmployee = useCallback(
    (nextBotId: string | null) => {
      setPersonaBotId(nextBotId)
      const currentBound = currentSession?.personaBotId ?? null
      if (starting || (currentSession && currentBound !== nextBotId)) {
        handleResetSession()
      }
      const nextBot = nextBotId
        ? localActiveEmployees.find((entry) => entry.id === nextBotId)
        : null
      if (nextBot) {
        toast.info(
          t(
            'pelago.ide.employeeSelector.switchedToEmployee',
            'Assigned {{name}} to assist this workspace.',
            { name: nextBot.name }
          )
        )
      } else {
        toast.info(
          t(
            'pelago.ide.employeeSelector.switchedToGeneral',
            'Switched to General Assistant for this workspace.'
          )
        )
      }
    },
    [currentSession, handleResetSession, localActiveEmployees, setPersonaBotId, starting, t]
  )

  const conversationKey = currentSession ? `${effectiveHostId}:${currentSession.sessionId}` : ''
  const viewTab = useMemo(
    () =>
      currentSession && worktreeId
        ? { tabId: currentSession.tabId, worktreeId, conversation: conversationKey }
        : null,
    [conversationKey, currentSession, worktreeId]
  )

  const quickPrompts = useMemo(
    () =>
      buildPelagoIdeAgentQuickPrompts({
        activeRelativePath: activeFile?.relativePath ?? null,
        isGitWorkspace,
        t
      }),
    [activeFile?.relativePath, isGitWorkspace, t]
  )

  return (
    <PelagoIdeAgentPanelView
      panelRef={panelRef}
      width={width}
      maxWidth={maxWidth}
      resizable={resizable}
      hidden={hidden}
      worktreeId={worktreeId}
      resizeHandlers={resizeHandlers}
      currentSession={currentSession}
      viewTab={viewTab}
      conversationKey={conversationKey}
      target={target}
      panelHasFocus={panelHasFocus}
      setPanelHasFocus={setPanelHasFocus}
      employeeBindingEnabled={employeeBindingEnabled}
      confirmingReset={confirmingReset}
      setConfirmingReset={setConfirmingReset}
      localActiveEmployees={localActiveEmployees}
      effectivePersonaBotId={effectivePersonaBotId}
      effectivePersonaBot={effectivePersonaBot}
      boundEmployeeUnavailable={boundEmployeeUnavailable}
      starting={starting}
      activeFileRelativePath={activeFile?.relativePath ?? null}
      gitChangedCount={gitEntries.length}
      agentMode={agentMode}
      setAgentMode={setAgentMode}
      activeSessionNeedsModelFabricSetup={activeSessionNeedsModelFabricSetup}
      effectiveAgent={effectiveAgent}
      availableAgents={availableAgents}
      quickPrompts={quickPrompts}
      waitingForFabricReadiness={waitingForFabricReadiness}
      draft={draft}
      launchError={launchError}
      needsModelFabricSetup={needsModelFabricSetup}
      needsRemoteExternalCliSetup={needsRemoteExternalCliSetup}
      setupAttentionCount={setupAttentionCount}
      onSelectEmployee={handleSelectEmployee}
      onResetSession={handleResetSession}
      onClosePanel={() => (onClose ? onClose() : setPelagoIdeRightAgentOpen(false))}
      onStartPrompt={(prompt) => void startSessionWithPrompt(prompt)}
      onDraftChange={setDraft}
      onAgentChange={(next) => {
        setLaunchError(null)
        setSetupAttentionCount(0)
        setSelectedAgent(next)
      }}
      onReviewChanges={handleReviewChanges}
      onOpenModelFabricSettings={handleOpenModelFabricSettings}
      onOpenAgentSettings={handleOpenAgentSettings}
    />
  )
}
