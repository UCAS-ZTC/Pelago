// Orchestration hook for PelagoIdeAgentPanel (workspace resolution, Model Routing Center, worktree provisioning & Turn-1 launch).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { useTranslate } from '@/i18n/use-translate'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { useBots, useBotsEnabled, useLocalBotsLoaded } from '@/lib/bot-catalog'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { isModelFabricSelectionRunnable } from '../../../shared/model-fabric/model-fabric-readiness'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { isRealWorkspaceFileTab } from './PelagoIdeAgentHeaderControls'
import type { IdeAgentMode } from './PelagoIdeAgentModeSelector'
import {
  buildPelagoIdeAgentQuickPrompts,
  isPelagoIdeGitWorkspace,
  resolvePelagoIdeWslDistro
} from './pelago-ide-agent-quick-prompts'
import { isModelFabricReady, resolvePelagoIdeAvailableAgents } from './pelago-ide-agent-readiness'
import { openPelagoIdeReviewChanges } from './pelago-ide-agent-review'
import {
  buildPelagoIdeWorkspaceTarget,
  executeStartSessionAttempt,
  provisionThreadWorktree
} from './pelago-ide-agent-session-launch'
import { setPelagoIdeActiveDraftThreadId } from './pelago-ide-agent-composer-drafts'
import {
  updatePelagoIdeAgentThread,
  usePelagoIdeActiveThread,
  usePelagoIdeAgentComposerDraft,
  usePelagoIdeAgentSession,
  usePelagoIdeAgentThreads,
  type PelagoIdeExecutionTarget
} from './pelago-ide-agent-session-registry'
import type { PelagoIdeModelSelectionRef } from './pelago-ide-agent-session-storage'
import { usePelagoIdeFocusedFileId } from './pelago-ide-focused-file'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'

type PanelUiState = {
  scopeKey: string; starting: boolean; launchError: string | null; setupAttentionCount: number
  draftExecutionTarget: PelagoIdeExecutionTarget; draftModelSelection: PelagoIdeModelSelectionRef | null
}
const emptyPanelUiState = (scopeKey: string): PanelUiState => ({
  scopeKey, starting: false, launchError: null, setupAttentionCount: 0, draftExecutionTarget: 'local', draftModelSelection: null
})

export function usePelagoIdeAgentPanel(worktreeId: string | null) {
  const t = useTranslate()
  const activeWorktree = useActiveWorktree()
  const detectedAgents = useAppStore((s) => readDetectedAgentsForWorktree(s, worktreeId))
  const disabledTuiAgents = useAppStore((s) => s.settings?.disabledTuiAgents)
  const enabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const defaultModelFabric = useAppStore((s) => s.settings?.pelagoDefaultModelFabric ?? null)
  const focusedFileId = usePelagoIdeFocusedFileId(worktreeId)
  const activeFileRelativePath = useAppStore((s) => {
    if (!worktreeId || !focusedFileId) {
      return null
    }
    const candidate = s.openFiles.find((f) => f.id === focusedFileId && f.worktreeId === worktreeId)
    return candidate && isRealWorkspaceFileTab(candidate) ? candidate.relativePath : null
  })
  const rawGitEntries = useAppStore((s) => (worktreeId ? s.gitStatusByWorktree[worktreeId] : undefined))
  const gitEntries = useMemo(() => rawGitEntries ?? [], [rawGitEntries])
  const ownerHostId = useAppStore((s) =>
    worktreeId ? resolveStructuredAgentSessionOwner(s, worktreeId, 'pelago-direct') : LOCAL_EXECUTION_HOST_ID
  )
  const effectiveHostId = ownerHostId ?? LOCAL_EXECUTION_HOST_ID
  const isLocalHost = effectiveHostId === LOCAL_EXECUTION_HOST_ID
  const wslDistro = useAppStore((s) => resolvePelagoIdeWslDistro(s, worktreeId, activeWorktree, effectiveHostId))
  const isGitWorkspace = useAppStore((s) => isPelagoIdeGitWorkspace(s, worktreeId, activeWorktree, effectiveHostId))
  const remoteRootPath = useAppStore((s) => {
    if (!worktreeId) { return null }
    if (activeWorktree?.id === worktreeId && activeWorktree.path) { return activeWorktree.path }
    const folderScope = parseWorkspaceKey(worktreeId)
    if (folderScope?.type === 'folder') {
      return selectFolderWorkspaces(s)?.find((f) => f.id === folderScope.folderWorkspaceId)?.folderPath ?? null
    }
    return s.getKnownWorktreeById?.(worktreeId, effectiveHostId)?.path ?? null
  })

  const { providers: fabricProviders, routeGroups: fabricRouteGroups, loading: fabricLoading } =
    useModelFabricProviders({ hostId: LOCAL_EXECUTION_HOST_ID, enabled: true })
  const pelagoDirectReady = useMemo(
    () => isModelFabricReady(fabricProviders, fabricRouteGroups),
    [fabricProviders, fabricRouteGroups]
  )
  const runnableDefaultModelFabric = useMemo(
    () =>
      defaultModelFabric &&
      isModelFabricSelectionRunnable(defaultModelFabric, fabricProviders, fabricRouteGroups)
        ? defaultModelFabric
        : null,
    [defaultModelFabric, fabricProviders, fabricRouteGroups]
  )
  const availableAgents = useMemo<TuiAgent[]>(
    () =>
      resolvePelagoIdeAvailableAgents({
        detectedAgents,
        hostId: effectiveHostId,
        isWslWorktree: Boolean(wslDistro),
        pelagoDirectReady,
        fabricLoading,
        disabledTuiAgents,
        pelagoEnabledExternalAgents: enabledExternalAgents ?? []
      }),
    [detectedAgents, disabledTuiAgents, effectiveHostId, enabledExternalAgents, fabricLoading, pelagoDirectReady, wslDistro]
  )

  const botsEnabled = useBotsEnabled()
  const localBotsLoaded = useLocalBotsLoaded()
  const threads = usePelagoIdeAgentThreads(effectiveHostId, worktreeId)
  const activeThread = usePelagoIdeActiveThread(effectiveHostId, worktreeId)
  const currentSession = usePelagoIdeAgentSession(effectiveHostId, worktreeId)
  const {
    draft, effectiveAgent, agentMode: draftAgentMode, personaBotId: draftPersonaBotId,
    setDraft, setSelectedAgent, setAgentMode: setDraftAgentMode, setPersonaBotId
  } = usePelagoIdeAgentComposerDraft(effectiveHostId, worktreeId, availableAgents, activeThread?.threadId ?? null)

  const activeSessionAgent = currentSession?.agent ?? activeThread?.agent ?? effectiveAgent
  const target = useMemo(
    () => structuredAgentSessionTargetForHost(ownerHostId, activeSessionAgent),
    [ownerHostId, activeSessionAgent]
  )
  const employeeBindingEnabled = botsEnabled && (isLocalHost || activeSessionAgent === 'pelago-direct')
  const allBots = useBots(employeeBindingEnabled)
  const localActiveEmployees = useMemo(
    () => (employeeBindingEnabled ? allBots.filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID && !bot.paused) : []),
    [allBots, employeeBindingEnabled]
  )

  const scopeKey = `${effectiveHostId}::${worktreeId ?? ''}`
  const [panelUiState, setPanelUiState] = useState<PanelUiState>(() => emptyPanelUiState(scopeKey))
  const scopedUi = panelUiState.scopeKey === scopeKey ? panelUiState : emptyPanelUiState(scopeKey)
  const { starting, launchError, setupAttentionCount, draftExecutionTarget, draftModelSelection } = scopedUi
  const requestSeqRef = useRef(0)

  const updateUi = useCallback(
    (patch: Partial<Omit<PanelUiState, 'scopeKey'>> | ((prev: PanelUiState) => Partial<Omit<PanelUiState, 'scopeKey'>>)) =>
      setPanelUiState((prev) => {
        const base = prev.scopeKey === scopeKey ? prev : emptyPanelUiState(scopeKey)
        return { ...base, ...(typeof patch === 'function' ? patch(base) : patch) }
      }),
    [scopeKey]
  )
  const setStarting = useCallback((next: boolean | ((p: boolean) => boolean)) => updateUi((b) => ({ starting: typeof next === 'function' ? next(b.starting) : next })), [updateUi])
  const setLaunchError = useCallback((launchError: string | null) => updateUi({ launchError }), [updateUi])
  const setSetupAttentionCount = useCallback((next: number | ((p: number) => number)) => updateUi((b) => ({ setupAttentionCount: typeof next === 'function' ? next(b.setupAttentionCount) : next })), [updateUi])
  const setDraftExecutionTarget = useCallback((draftExecutionTarget: PelagoIdeExecutionTarget) => updateUi({ draftExecutionTarget }), [updateUi])
  const setDraftModelSelection = useCallback((draftModelSelection: PelagoIdeModelSelectionRef | null) => updateUi({ draftModelSelection }), [updateUi])

  useEffect(() => {
    requestSeqRef.current += 1
  }, [scopeKey])

  useEffect(() => {
    setPelagoIdeActiveDraftThreadId(effectiveHostId, worktreeId, activeThread?.threadId ?? null)
  }, [activeThread?.threadId, effectiveHostId, worktreeId])

  const effectiveMode: IdeAgentMode = activeThread?.agentMode ?? draftAgentMode
  const executionTarget: PelagoIdeExecutionTarget = activeThread?.sessionId
    ? activeThread.executionTarget
    : activeThread?.executionTarget ?? (isGitWorkspace ? draftExecutionTarget : 'local')
  const effectiveModelSelection = activeThread?.modelSelection ?? draftModelSelection ?? runnableDefaultModelFabric

  const handleModeChange = useCallback(
    (next: IdeAgentMode) => {
      setDraftAgentMode(next)
      if (worktreeId && activeThread) {
        updatePelagoIdeAgentThread(effectiveHostId, worktreeId, activeThread.threadId, { agentMode: next })
      }
    },
    [activeThread, effectiveHostId, setDraftAgentMode, worktreeId]
  )

  const handleExecutionTargetChange = useCallback(
    (next: PelagoIdeExecutionTarget) => {
      const safeNext: PelagoIdeExecutionTarget = isGitWorkspace ? next : 'local'
      setDraftExecutionTarget(safeNext)
      if (worktreeId && activeThread && !activeThread.sessionId) {
        updatePelagoIdeAgentThread(effectiveHostId, worktreeId, activeThread.threadId, { executionTarget: safeNext })
      }
    },
    [activeThread, effectiveHostId, isGitWorkspace, setDraftExecutionTarget, worktreeId]
  )

  const handleModelSelect = useCallback(
    (selection: PelagoIdeModelSelectionRef) => {
      setDraftModelSelection(selection)
      setSelectedAgent('pelago-direct')
      setLaunchError(null)
      setSetupAttentionCount(0)
      if (worktreeId && activeThread && (!currentSession || currentSession.agent === 'pelago-direct')) {
        updatePelagoIdeAgentThread(effectiveHostId, worktreeId, activeThread.threadId, {
          agent: 'pelago-direct', modelSelection: selection
        })
      }
    },
    [activeThread, currentSession, effectiveHostId, setDraftModelSelection, setLaunchError, setSelectedAgent, setSetupAttentionCount, worktreeId]
  )

  const effectivePersonaBotId = employeeBindingEnabled
    ? currentSession ? (currentSession.personaBotId ?? null) : draftPersonaBotId
    : null
  const effectivePersonaBot = useMemo(
    () => (effectivePersonaBotId ? (localActiveEmployees.find((bot) => bot.id === effectivePersonaBotId) ?? null) : null),
    [effectivePersonaBotId, localActiveEmployees]
  )
  const boundEmployeeUnavailable = Boolean(
    employeeBindingEnabled && localBotsLoaded && currentSession?.personaBotId && !effectivePersonaBot
  )

  const handleOpenModelFabricSettings = useCallback(() => {
    switchPelagoWorkspaceTier('simple', { exitZen: true, skipRestore: true })
    useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'models' })
  }, [])

  const handleReviewChanges = useCallback(() => {
    const reviewWtId =
      activeThread?.executionTarget === 'worktree' && activeThread.targetWorktreeId ? activeThread.targetWorktreeId : worktreeId
    const reviewWtPath = reviewWtId
      ? (useAppStore.getState().getKnownWorktreeById?.(reviewWtId, effectiveHostId)?.path ?? remoteRootPath)
      : remoteRootPath
    openPelagoIdeReviewChanges({
      worktreeId: reviewWtId,
      worktreePath: reviewWtPath,
      gitEntries,
      placementWorkspaceId: worktreeId,
      isGitWorkspace,
      hostId: effectiveHostId
    })
  }, [activeThread?.executionTarget, activeThread?.targetWorktreeId, effectiveHostId, gitEntries, isGitWorkspace, remoteRootPath, worktreeId])

  const startSessionWithPrompt = useCallback(
    async ({ prompt, contextBlocks }: { prompt: string; contextBlocks?: string }) => {
      const trimmed = prompt.trim()
      if (!trimmed || !worktreeId || !target || !effectiveAgent || starting || (effectiveAgent === 'pelago-direct' && fabricLoading)) { return }
      if (effectiveAgent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady) {
        const message = t('pelago.ide.directNeedsProvider', 'No AI model is connected yet. Add an API key or a local Ollama model in the Model Routing Center, or choose another coding agent below.')
        setLaunchError(message)
        setSetupAttentionCount((count) => count + 1)
        toast.warning(message, { action: { label: t('pelago.ide.configureModelFabric', 'Configure Model Routing Center'), onClick: handleOpenModelFabricSettings } })
        return
      }
      const seq = ++requestSeqRef.current
      setStarting(true)
      setLaunchError(null)
      let sessionWorktreeId = worktreeId
      let targetBranch = activeThread?.targetBranch
      let targetRoot = remoteRootPath
      if (executionTarget === 'worktree' && isGitWorkspace) {
        if (activeThread?.targetWorktreeId) {
          sessionWorktreeId = activeThread.targetWorktreeId
          targetRoot = useAppStore.getState().getKnownWorktreeById?.(sessionWorktreeId, effectiveHostId)?.path ?? remoteRootPath
        } else {
          const provisioned = await provisionThreadWorktree({ worktreeId, hostId: effectiveHostId, prompt: trimmed })
          if (seq !== requestSeqRef.current) { return }
          if (!provisioned.ok) { setStarting(false); setLaunchError(provisioned.message); toast.error(provisioned.message); return }
          sessionWorktreeId = provisioned.worktreeId
          targetBranch = provisioned.branch
          targetRoot = provisioned.path
        }
      }
      const workspaceTarget = buildPelagoIdeWorkspaceTarget({ worktreeId: sessionWorktreeId, effectiveHostId, remoteRootPath: targetRoot, wslDistro })
      await executeStartSessionAttempt(
        {
          target, hostId: effectiveHostId, worktreeId, sessionWorktreeId, executionTarget, targetBranch,
          threadId: activeThread?.threadId, agent: effectiveAgent, agentMode: effectiveMode,
          defaultModelFabric: runnableDefaultModelFabric, modelSelection: effectiveModelSelection,
          personaBotId: effectivePersonaBot?.id ?? null, personaBotName: effectivePersonaBot?.name ?? null,
          workspaceTarget, activeRelativePath: activeFileRelativePath, contextBlocks, prompt: trimmed,
          isCurrent: () => seq === requestSeqRef.current
        },
        { onSuccess: () => setDraft(''), onError: (msg) => setLaunchError(msg), onDone: () => setStarting(false) }
      )
    },
    [
      activeFileRelativePath, activeThread?.targetBranch, activeThread?.targetWorktreeId, activeThread?.threadId,
      effectiveAgent, effectiveHostId, effectiveMode, effectiveModelSelection, effectivePersonaBot?.id, effectivePersonaBot?.name,
      executionTarget, fabricLoading, handleOpenModelFabricSettings, isGitWorkspace, pelagoDirectReady, remoteRootPath,
      runnableDefaultModelFabric, setDraft, setLaunchError, setSetupAttentionCount, setStarting, starting, t, target, worktreeId, wslDistro
    ]
  )

  const quickPrompts = useMemo(
    () => buildPelagoIdeAgentQuickPrompts({ activeRelativePath: activeFileRelativePath, isGitWorkspace, t }),
    [activeFileRelativePath, isGitWorkspace, t]
  )

  return {
    effectiveHostId, remoteRootPath, isGitWorkspace, target, threads, activeThread, currentSession,
    effectiveAgent, availableAgents, fabricProviders, fabricRouteGroups, effectiveModelSelection,
    runnableDefaultModelFabric, employeeBindingEnabled, localActiveEmployees, effectivePersonaBotId,
    effectivePersonaBot, boundEmployeeUnavailable, starting, launchError, setupAttentionCount,
    activeFileRelativePath, draft, draftAgentMode, draftModelSelection, effectiveMode, executionTarget, quickPrompts,
    requestSeqRef,
    needsModelFabricSetup: effectiveAgent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady,
    activeSessionNeedsModelFabricSetup: currentSession?.agent === 'pelago-direct' && !fabricLoading && !pelagoDirectReady,
    waitingForFabricReadiness: effectiveAgent === 'pelago-direct' && fabricLoading,
    setDraft, setSelectedAgent, setDraftAgentMode, setPersonaBotId, setStarting, setLaunchError,
    setSetupAttentionCount, setDraftExecutionTarget, setDraftModelSelection,
    handleModeChange, handleExecutionTargetChange, handleModelSelect, handleOpenModelFabricSettings,
    handleReviewChanges, startSessionWithPrompt
  }
}
